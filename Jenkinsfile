def gv

pipeline {
    agent any

    tools {
        nodejs 'node-22'
    }

    environment {
        AWS_ACCESS_KEY_ID     = credentials('jenkins-aws_access_key_id')
        AWS_SECRET_ACCESS_KEY = credentials('jenkins-aws_secret_access_key')
        AWS_DEFAULT_REGION    = 'ap-south-1'
        APP_NAME              = 'snippet-vault'
    }

    stages {
        stage("init") {
            steps {
                script {
                    gv = load "script.groovy"
                    env.REDIS_HOST   = sh(script: 'aws ssm get-parameter --name "/snippet-vault/redis-host" --query "Parameter.Value" --output text', returnStdout: true).trim()
                    env.ECR_URL      = sh(script: 'aws ssm get-parameter --name "/snippet-vault/ecr_url" --query "Parameter.Value" --output text', returnStdout: true).trim()
                    env.ECR_REGISTRY = env.ECR_URL.tokenize('/')[0]
                    env.EKS_CLUSTER  = sh(script: 'aws ssm get-parameter --name "/snippet-vault/eks-cluster-name" --query "Parameter.Value" --output text', returnStdout: true).trim()
                }
            }
        }

        stage("increment version") {
            steps {
                script {
                    gv.incrementVersion()
                }
            }
        }

        stage("build image") {
            steps {
                script {
                    gv.buildImage()
                }
            }
        }

        stage("deploy") {
            steps {
                script {
                    gv.deployApp()
                }
            }
        }

        stage("commit version update") {
            steps {
                script {
                    gv.commitVersion()
                }
            }
        }
    }

    post {
        always {
            cleanWs()
        }
    }
}