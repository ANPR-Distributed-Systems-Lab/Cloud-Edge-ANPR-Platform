# Web dashboard (Angular SPA): a private bucket served through CloudFront, which also forwards
# /api/* to the API Gateway, so the browser talks to a single origin and needs no CORS.

module "frontend_bucket" {
  source = "../../modules/s3-bucket"

  name                                = "${local.name}-frontend-${data.aws_caller_identity.current.account_id}"
  read_by_cloudfront_distribution_arn = aws_cloudfront_distribution.frontend.arn
}

# CloudFront signs its requests to the bucket (SigV4); the bucket policy admits only this distribution.
resource "aws_cloudfront_origin_access_control" "frontend" {
  name                              = "${local.name}-frontend"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Angular routes (/config/camera) are not files in the bucket: a path without a file extension
# gets index.html, and the Angular router picks the screen from the address bar.
resource "aws_cloudfront_function" "frontend" {
  name    = "${local.name}-frontend-spa"
  runtime = "cloudfront-js-2.0"
  publish = true

  code = <<-EOT
    function handler(event) {
      var request = event.request;
      if (!request.uri.includes('.')) {
        request.uri = '/index.html';
      }
      return request;
    }
  EOT
}

# AWS managed policies, looked up by name.
data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

data "aws_cloudfront_response_headers_policy" "security_headers" {
  name = "Managed-SecurityHeadersPolicy"
}

resource "aws_cloudfront_distribution" "frontend" {
  enabled             = true
  default_root_object = "index.html"
  price_class         = "PriceClass_100"

  origin {
    origin_id                = "frontend-bucket"
    domain_name              = module.frontend_bucket.regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.frontend.id
  }

  origin {
    origin_id   = "api-gateway"
    domain_name = replace(module.api.api_endpoint, "https://", "")

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id           = "frontend-bucket"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.security_headers.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.frontend.arn
    }
  }

  # The API is never cached and gets every viewer header except Host (Authorization and
  # X-Trace-Id included): API Gateway recognises the API only by its own host name.
  ordered_cache_behavior {
    path_pattern             = "/api/*"
    target_origin_id         = "api-gateway"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.caching_disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # Default *.cloudfront.net certificate; a custom domain would need Route 53 and ACM.
  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# Role the frontend deploy workflow assumes through GitHub OIDC; no AWS keys are stored in GitHub.
module "frontend_deploy_role" {
  source = "../../modules/github-frontend-deploy-role"

  name                 = "${local.name}-frontend-deploy"
  oidc_provider_arn    = aws_iam_openid_connect_provider.github.arn
  github_repository    = var.github_repository
  github_owner_id      = var.github_owner_id
  github_repository_id = var.github_repository_id
  github_environment   = var.environment

  bucket_arn       = module.frontend_bucket.arn
  distribution_arn = aws_cloudfront_distribution.frontend.arn
}
