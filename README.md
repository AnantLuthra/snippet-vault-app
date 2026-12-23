# Snippet Vault

A Node.js snippet CRUD application backed by Redis, with Docker, Helm, Jenkins, AWS ECR, and EKS deployment support.

![Node.js](https://img.shields.io/badge/Node.js-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?logo=express&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-DC382D?logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)
![Kubernetes](https://img.shields.io/badge/Kubernetes-326CE5?logo=kubernetes&logoColor=white)
![Helm](https://img.shields.io/badge/Helm-0F1689?logo=helm&logoColor=white)
![Jenkins](https://img.shields.io/badge/Jenkins-D24939?logo=jenkins&logoColor=white)

## Overview

Snippet Vault provides an HTTP interface for creating, listing, retrieving, and deleting text snippets. The application runs on Express and stores snippets, indexes, and TTL values in Redis.

The repository is designed around a cost-conscious, production-style AWS architecture: application pods run on Amazon EKS, Redis runs on an EC2 host, and Jenkins builds and publishes versioned Docker images to Amazon ECR. Terraform and monitoring manifest directories are not currently present in this repository, so the AWS and observability components described below are target infrastructure rather than resources provisioned by this checkout.

## Architecture

```mermaid
flowchart LR
    User[Public user] -->|HTTP port 80| LB[AWS Load Balancer<br/>Kubernetes Service type LoadBalancer]
    LB -->|targetPort 3000| Pods[Snippet Vault pods<br/>EKS worker nodes]
    Pods -->|TCP port 6379| Redis[Redis on EC2<br/>Target architecture: private IP, EBS, restricted SG]

    subgraph CI_CD[Jenkins CI/CD]
        Git[GitHub repository] -->|Webhook or manual trigger| Jenkins[Jenkins pipeline]
        Jenkins -->|npm version patch| Package[package.json version]
        Jenkins -->|Docker build and push| ECR[Amazon ECR]
        Jenkins -->|AWS SSM values<br/>EKS kubeconfig<br/>Helm upgrade| EKS[Amazon EKS]
        ECR -->|Pod image pull via worker IAM role| Pods
    end

    subgraph Observability[Optional target observability stack]
        Prometheus[Prometheus] -->|scrape| Metrics[/metrics on prom-client/]
        Prometheus -->|Redis exporter port 9121| Redis
        Prometheus -->|Node exporter port 9100| Nodes[EKS nodes]
        Grafana[Grafana] -->|PromQL| Prometheus
        Prometheus --> Alertmanager[Alertmanager]
    end

    Pods --> Metrics
```

### Request flow

1. A public user sends an HTTP request to port `80` on the Kubernetes `LoadBalancer` Service.
2. The Service routes traffic to container port `3000`, where [server.js](server.js) listens.
3. The Express application reads and writes Redis data through `REDIS_HOST` and `REDIS_PORT`, with Redis defaulting to `localhost:6379` locally.
4. `/health` calls `redis.ping()` and returns `200` when Redis responds or `503` otherwise.
5. `/metrics` exposes Prometheus metrics from `prom-client`.

### AWS target design

- EKS worker nodes run the Snippet Vault pods.
- Redis is intended to run on EC2 at a private IP on port `6379`, backed by persistent EBS storage.
- The Redis Security Group should permit TCP `6379` only from the EKS worker node Security Group.
- Jenkins reads Redis host, ECR URL, and EKS cluster name from AWS SSM Parameter Store.
- EKS worker nodes should pull private ECR images through the node IAM role. The repository does not include `imagePullSecrets` configuration.

### Observability status

The application exposes `/metrics`, but this repository does not contain Helm monitoring manifests, a ServiceMonitor, a PrometheusRule, or a deployment of kube-prometheus-stack. Prometheus, Grafana, Alertmanager, Redis Exporter on port `9121`, and Node Exporter on port `9100` are therefore target components, not installed repository resources.

## Tech Stack

| Area | Technology |
|---|---|
| Application | Node.js, Express, `crypto`, `prom-client`, Redis client |
| Frontend | Static HTML, CSS, and browser JavaScript |
| Container | Docker, multi-stage Alpine build |
| Registry | Amazon Elastic Container Registry |
| Orchestration | Amazon EKS, Kubernetes Deployment and LoadBalancer Service |
| Packaging | Helm |
| CI/CD | Jenkins Declarative Pipeline, Groovy, npm, Docker, AWS CLI, Helm |
| Cloud and infrastructure | AWS SSM, ECR, EKS, EC2/Redis target architecture |
| Persistence | Redis with TTL support and a sorted-set snippet index |

## Project Structure

| Path | Purpose |
|---|---|
| [server.js](server.js) | Express API, Redis client, static frontend serving, health, stress, metrics, and snippet CRUD |
| [public/index.html](public/index.html) | Snippet Vault browser interface |
| [package.json](package.json) | npm package metadata, dependencies, and `npm start` script |
| [package-lock.json](package-lock.json) | Locked npm dependency graph |
| [Dockerfile](Dockerfile) | Multi-stage production Node.js image |
| [Jenkinsfile](Jenkinsfile) | Jenkins declarative pipeline stages and AWS credentials |
| [script.groovy](script.groovy) | Shared pipeline functions for versioning, image build/push, Helm deployment, and Git commit |
| [charts/snippet-vault/Chart.yaml](charts/snippet-vault/Chart.yaml) | Helm chart metadata |
| [charts/snippet-vault/values.yaml](charts/snippet-vault/values.yaml) | Deployment, container, environment, and Service values |
| [charts/snippet-vault/templates/deployment.yaml](charts/snippet-vault/templates/deployment.yaml) | Kubernetes Deployment template |
| [charts/snippet-vault/templates/service.yaml](charts/snippet-vault/templates/service.yaml) | Kubernetes LoadBalancer Service template |
| [.gitignore](.gitignore) | Generated, secret, log, and local Kubernetes exclusions |
| [AGENTS.md](AGENTS.md) | Repository guidance for coding agents |

## Application API

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/health` | Check Redis connectivity |
| `GET` | `/stress?n=200000` | Run synchronous PBKDF2 CPU load for capacity testing |
| `GET` | `/metrics` | Return Prometheus metrics |
| `POST` | `/api/snippets` | Create a snippet |
| `GET` | `/api/snippets` | List snippets and remaining TTL |
| `GET` | `/api/snippets/:id` | Retrieve one snippet |
| `DELETE` | `/api/snippets/:id` | Delete one snippet |

Create a snippet:

```bash
curl -X POST http://localhost:3000/api/snippets \
  -H 'Content-Type: application/json' \
  -d '{"title":"Deploy command","language":"bash","ttl":3600,"content":"helm upgrade --install snippet-vault ./charts/snippet-vault"}'
```

## CI/CD Pipeline

[Jenkinsfile](Jenkinsfile) defines five pipeline stages:

1. **init**: loads [script.groovy](script.groovy), retrieves Redis host, ECR URL, and EKS cluster name from AWS SSM Parameter Store, and derives the ECR registry hostname.
2. **increment version**: runs `npm version patch --no-git-tag-version` and creates an image tag as `${packageVersion}-${BUILD_NUMBER}`.
3. **build image**: builds the Docker image, logs in to ECR with `aws ecr get-login-password`, and pushes the unique tag.
4. **deploy**: creates a dynamic kubeconfig at `$WORKSPACE/.kube/config` with `aws eks update-kubeconfig`, then runs `helm upgrade --install` against the existing chart. The `.kube` directory must exist or be created before `update-kubeconfig`.
5. **commit version update**: configures Git identity, commits `package.json` and `package-lock.json`, and pushes `HEAD:master` to `https://github.com/AnantLuthra/snippet-vault-app.git`.

The pipeline sets `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION=ap-south-1`, and `APP_NAME=snippet-vault`. It retrieves these SSM values:

- `/snippet-vault/redis-host`
- `/snippet-vault/ecr_url`
- `/snippet-vault/eks-cluster-name`

It also requires Jenkins credentials with IDs `jenkins-aws_access_key_id`, `jenkins-aws_secret_access_key`, and `git-credentials`, plus the Jenkins `node-22` Node.js tool. AWS credentials are supplied to the Jenkins environment and are not read from a static `~/.aws/credentials` file.

Recommended Jenkins setup:

- Pipeline Utility Steps plugin for reading `package.json` with `readJSON`.
- Workspace Cleanup plugin for `cleanWs()`.
- A Git webhook for automated builds.
- Separate SCM and AWS credential scopes so credentials are not exposed in shell output.
- Jenkins webhook loop protection, since the commit stage pushes a version bump to `master` back to the repository.

## Key Engineering Decisions

- AWS SSM Parameter Store avoids storing environment-specific Redis, ECR, and EKS values directly in Jenkins code or chart values. Jenkins reads the three `/snippet-vault/*` parameters during the init stage.
- EKS worker nodes can pull from private ECR through the node IAM role. A managed-node role with `AmazonEC2ContainerRegistryReadOnly` or an equivalent policy is the intended setup, avoiding `imagePullSecrets`.
- A `LoadBalancer` Service is a direct fit for this single public application: it exposes port `80` and forwards to port `3000`.
- For multi-service routing or TLS with ACM, a `ClusterIP` Service behind an AWS Application Load Balancer Ingress would be a better production pattern.
- `--set appImage`, `--set appVersion`, and `--set-string containerEnvVar[0].value` pass runtime values without editing [values.yaml](charts/snippet-vault/values.yaml) during deployment.
- The chart uses Kubernetes `Deployment` defaults for rolling pod replacement. Helm deployments should use unique `${version}-${BUILD_NUMBER}` tags rather than `:latest`.
- Prometheus and Grafana should remain ClusterIP resources in this lab setup and be accessed through `kubectl port-forward`.

## Getting Started

### Local prerequisites

- Node.js 22
- npm
- Redis
- Docker, for container builds
- Helm and kubectl, for Kubernetes deployment
- Access to a reachable Kubernetes cluster for Helm deployment

### Run locally

Redis must be reachable before snippet CRUD and `/health` will succeed.

```bash
npm install
REDIS_HOST=127.0.0.1 REDIS_PORT=6379 npm start
```

Open `http://localhost:3000`.

Verify the application:

```bash
curl http://localhost:3000/health
curl http://localhost:3000/metrics
curl http://localhost:3000/api/snippets
```

### Build and run with Docker

```bash
docker build -t snippet-vault:dev .
docker run --rm -p 3000:3000 \
  -e REDIS_HOST=host.docker.internal \
  -e REDIS_PORT=6379 \
  snippet-vault:dev
```

### Deploy manually with Helm

The chart values use `appImage`, `appVersion`, `containerEnvVar`, `containerPort`, `servicePort`, and `serviceType`. The Deployment template must receive a registry repository and version tag as separate values. The current chart defaults contain `image_url` and `ec2_instance_ip` placeholders; Jenkins overrides the image and first `REDIS_HOST` environment value before deployment. CPU and memory request/limit values are currently commented out in the Deployment template.

```bash
helm upgrade --install snippet-vault ./charts/snippet-vault \
  --set appImage="$ECR_URL" \
  --set appVersion="$IMAGE_NAME" \
  --set-string "containerEnvVar[0].value=$REDIS_HOST"
```

Validate the chart before deployment:

```bash
helm lint ./charts/snippet-vault
helm template snippet-vault ./charts/snippet-vault
```

Verify Kubernetes resources:

```bash
kubectl get nodes
kubectl get pods
kubectl get deployment snippet-vault
kubectl get service snippet-vault
kubectl describe service snippet-vault
kubectl get endpoints snippet-vault
```

With the current `servicePort: 80` and `containerPort: 3000` values, retrieve the external LoadBalancer address and test the application:

```bash
kubectl get service snippet-vault -w
LB_ADDRESS=$(kubectl get service snippet-vault -o jsonpath='{.status.loadBalancer.ingress[0].hostname}{.status.loadBalancer.ingress[0].ip}')
curl "http://$LB_ADDRESS/health"
```

### Optional monitoring port-forward commands

No monitoring manifests are included in this repository. If kube-prometheus-stack is installed separately, typical lab access is:

```bash
kubectl get pods -n monitoring
kubectl port-forward -n monitoring service/grafana 3001:80
kubectl port-forward -n monitoring service/prometheus-kube-prometheus-prometheus 9090:9090
```

Change default Grafana credentials before exposing the dashboard outside the local lab environment.

## Cleanup

Before destroying AWS infrastructure through Terraform, remove Kubernetes resources that may own a cloud Load Balancer:

```bash
helm uninstall snippet-vault
kubectl delete service snippet-vault
```

Terraform teardown may otherwise encounter AWS `DependencyViolation` errors while an external Load Balancer or related network dependency is still present.

## Future Enhancements

- Add a custom domain and ACM TLS certificate with an Ingress and AWS Load Balancer Controller.
- Add Kubernetes liveness and readiness probes for `/health`.
- Enable external monitoring manifests with a Redis Exporter ServiceMonitor and PrometheusRules.
- Restrict Grafana access through an internal ALB, corporate VPN, SSO, and RBAC.
- Add ConfigMap checksum annotations if application configuration moves to ConfigMaps.
- Adopt GitOps with Argo CD or Flux for declarative EKS reconciliation.

## Author

[Anant Luthra](https://github.com/AnantLuthra)
