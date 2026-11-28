# ---------------------------------------------------------------- platform

output "vpc_id" {
  value = module.network.vpc_id
}

output "public_subnet_ids" {
  value = module.network.public_subnet_ids
}

output "ecs_cluster_name" {
  value = module.cluster.cluster_name
}

output "api_endpoint" {
  description = "Public base URL of the API."
  value       = module.api.api_endpoint
}

# ---------------------------------------------------------------- GitHub workflows
# Role ARNs to store as variables of the GitHub environment 'dev' (Settings -> Environments).

output "env_power_role_arn" {
  description = "Set as AWS_POWER_ROLE_ARN."
  value       = module.env_power_role.role_arn
}

# ---------------------------------------------------------------- operations-service

output "operations_ecr_repository_url" {
  value = module.operations_ecr.repository_url
}

output "operations_service_name" {
  value = module.operations_service.service_name
}

output "operations_deploy_role_arn" {
  description = "Set as AWS_OPERATIONS_DEPLOY_ROLE_ARN."
  value       = module.operations_deploy_role.role_arn
}

# ---------------------------------------------------------------- device-management-service

output "device_management_ecr_repository_url" {
  value = module.device_management_ecr.repository_url
}

output "device_management_service_name" {
  value = module.device_management_service.service_name
}

output "device_management_deploy_role_arn" {
  description = "Set as AWS_DEVICE_MANAGEMENT_DEPLOY_ROLE_ARN."
  value       = module.device_management_deploy_role.role_arn
}

# ---------------------------------------------------------------- frontend

output "frontend_url" {
  description = "Address of the web dashboard."
  value       = "https://${aws_cloudfront_distribution.frontend.domain_name}"
}

output "frontend_bucket_name" {
  value = module.frontend_bucket.name
}

output "frontend_distribution_id" {
  value = aws_cloudfront_distribution.frontend.id
}

output "frontend_deploy_role_arn" {
  description = "Set as AWS_FRONTEND_DEPLOY_ROLE_ARN."
  value       = module.frontend_deploy_role.role_arn
}

# ---------------------------------------------------------------- events and storage

output "edge_events_topic_arn" {
  value = aws_sns_topic.edge_events.arn
}

output "operations_events_queue_url" {
  value = module.operations_events_queue.queue_url
}

output "operations_events_dlq_url" {
  description = "Messages operations-service failed to process 5 times; inspect and redrive from here."
  value       = module.operations_events_queue.dlq_url
}

output "device_events_topic_arn" {
  value = aws_sns_topic.device_events.arn
}

output "operations_device_events_queue_url" {
  value = module.operations_device_events_queue.queue_url
}

output "operations_device_events_dlq_url" {
  description = "Device events operations-service failed to process 5 times; inspect and redrive from here."
  value       = module.operations_device_events_queue.dlq_url
}

output "storage_bucket_name" {
  value = module.storage_bucket.name
}

output "models_bucket_name" {
  description = "Where anpr-publish-model (ml-models) uploads model versions."
  value       = module.models_bucket.name
}

output "devices_table_name" {
  value = module.devices_table.name
}

output "device_configurations_table_name" {
  value = module.device_configurations_table.name
}

output "device_metrics_table_name" {
  value = module.device_metrics_table.name
}

output "user_pool_id" {
  description = "Cognito user pool of web users and devices (see auth.tf for how people are created; devices are created by device-management-service)."
  value       = module.user_pool.user_pool_id
}

output "user_pool_client_ids" {
  description = "App client ids by name (web, device); what a client passes when it signs in."
  value       = module.user_pool.client_ids
}

output "terraform_role_arn" {
  description = "Value for the AWS_TERRAFORM_ROLE_ARN variable in the GitHub environment dev-terraform."
  value       = module.terraform_role.role_arn
}

output "db_access_host_instance_id" {
  description = "Target of the SSM sessions to the databases (scripts/environment/db_tunnel.py finds it by itself)."
  value       = module.db_access_host.instance_id
}

output "reset_role_arn" {
  description = "Set as AWS_RESET_ROLE_ARN in the GitHub environment dev-reset."
  value       = module.reset_role.role_arn
}
