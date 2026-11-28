# IAM role that the frontend deploy workflow assumes (via OpenID Connect) to publish the built
# web dashboard. Trust works as in github-deploy-role; the permissions cover one bucket and
# one CloudFront distribution only.

variable "name" {
  description = "Role name, e.g. anpr-dev-frontend-deploy."
  type        = string
}

variable "oidc_provider_arn" {
  description = "ARN of the account's GitHub OIDC identity provider."
  type        = string
}

variable "github_repository" {
  description = "Only workflows of this repository may assume the role, as owner/name."
  type        = string
}

variable "github_owner_id" {
  description = "Numeric GitHub id of the owner (organization)."
  type        = string
}

variable "github_repository_id" {
  description = "Numeric GitHub id of the repository; unlike the name it never changes."
  type        = string
}

variable "github_environment" {
  description = "Only jobs running in this GitHub environment may assume the role (e.g. dev)."
  type        = string
}

variable "bucket_arn" {
  description = "ARN of the bucket the role uploads the built frontend to."
  type        = string
}

variable "distribution_arn" {
  description = "ARN of the CloudFront distribution whose cache the role invalidates."
  type        = string
}

# GitHub puts the immutable numeric ids into the token's sub claim:
#   repo:<owner>@<owner_id>/<name>@<repo_id>:environment:<environment>
locals {
  github_owner = split("/", var.github_repository)[0]
  github_name  = split("/", var.github_repository)[1]

  oidc_subject = "repo:${local.github_owner}@${var.github_owner_id}/${local.github_name}@${var.github_repository_id}:environment:${var.github_environment}"
}

data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [var.oidc_provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    # Without this condition any GitHub repository could assume the role.
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [local.oidc_subject]
    }
  }
}

resource "aws_iam_role" "this" {
  name               = var.name
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

# What aws s3 sync --delete and the cache invalidation need, nothing more.
data "aws_iam_policy_document" "permissions" {
  statement {
    sid       = "ListBucket"
    actions   = ["s3:ListBucket"]
    resources = [var.bucket_arn]
  }

  statement {
    sid       = "WriteObjects"
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = ["${var.bucket_arn}/*"]
  }

  statement {
    sid       = "InvalidateCache"
    actions   = ["cloudfront:CreateInvalidation"]
    resources = [var.distribution_arn]
  }
}

resource "aws_iam_role_policy" "this" {
  name   = "deploy"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.permissions.json
}

output "role_arn" {
  description = "ARN of the role; store it as AWS_FRONTEND_DEPLOY_ROLE_ARN in the GitHub environment."
  value       = aws_iam_role.this.arn
}
