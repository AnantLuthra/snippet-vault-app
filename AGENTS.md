# Repository Guidance

## Project

- This is an Express/Node.js app in [server.js](server.js), with static frontend assets in [public/index.html](public/index.html).
- Redis is external; configure `REDIS_HOST` and optionally `REDIS_PORT` through environment variables.
- The app listens on `PORT` (default `3000`) and `/health` reports Redis connectivity.
- Use [package.json](package.json) as the dependency and script source of truth.

## Development

- Install dependencies with `npm install`.
- Start locally with `npm start`; Redis must be reachable for snippet CRUD and `/health` to succeed.
- There is no test script or lint configuration yet. Run `npm start` or `curl` key routes after backend changes.
- Preserve existing API routes and JSON response shapes unless the task explicitly changes them.
- Keep the `/stress` endpoint restricted or remove it from production if high CPU exposure is a concern.

## Docker

- Build from the repository root: `docker build -t snippet-vault:dev .`
- Run the container with `-p 3000:3000` and pass `REDIS_HOST` or `REDIS_PORT` when needed.
- Keep the runtime image production-only and leave application port `3000` aligned across [Dockerfile](Dockerfile), [server.js](server.js), chart values, and the Service.

## Helm

- Main chart: [charts/snippet-vault](charts/snippet-vault).
- Configure deployment and Service names, replicas, image, ports, environment variables, and resources in [charts/snippet-vault/values.yaml](charts/snippet-vault/values.yaml).
- Deployment and Service templates must use matching labels and Service/target ports.
- `containerPort` is the app listener; `servicePort` is the Service listener.
- Validate changes with `helm lint ./charts/snippet-vault` and `helm template snippet-vault ./charts/snippet-vault`.

## Jenkins and Deployment

- [Jenkinsfile](Jenkinsfile) loads [script.groovy](script.groovy), builds/pushes an ECR image, deploys through Helm-related Kubernetes operations, and commits version updates.
- Do not commit credentials or AWS IDs; Jenkins credentials and AWS SSM parameters must remain external.
- Jenkins retrieves `REDIS_HOST` and ECR settings from AWS SSM. Do not replace these with hard-coded workstation or EC2 values.
- Before editing deployment logic, preserve the existing version, image name, Git commit, and credential flows.
