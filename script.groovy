def incrementVersion(){
    echo 'Incrementing Version...'

    sh 'npm version patch --no-git-tag-version'
    def version = sh(
        script: '''node -p "require('./package.json').version"''',
        returnStdout: true
    ).trim()
    env.IMAGE_NAME = "${version}-${BUILD_NUMBER}"
    echo "Image tag set to: ${env.IMAGE_NAME}"
}


def buildImage() {
    echo "Building the docker image..."
    sh '''
    docker build -t "$ECR_URL:$IMAGE_NAME" .
    aws ecr get-login-password --region "$AWS_DEFAULT_REGION" | docker login --username AWS --password-stdin "$ECR_REGISTRY"
    docker push "$ECR_URL:$IMAGE_NAME"
    '''
}

def deployApp() {
    echo "Deploying to eks cluster"
    sh '''
    export KUBECONFIG="$WORKSPACE/.kube/config"
    aws eks update-kubeconfig --region "$AWS_DEFAULT_REGION" --name "$EKS_CLUSTER"

    helm upgrade --install "$APP_NAME" ./charts/snippet-vault \
        --set appImage="$ECR_URL" \
        --set appVersion="$IMAGE_NAME" \
        --set-string "containerEnvVar[0].name=REDIS_HOST" \
        --set-string "containerEnvVar[0].value=$REDIS_HOST"
    '''
}

def commitVersion(){
    withCredentials([gitUsernamePassword(
        credentialsId: 'git-credentials',
        gitToolName: 'Default'
    )]) {
        sh '''
            git config user.email "jenkins@example.com"
            git config user.name "jenkins"

            git add package.json package-lock.json
            git commit -m "ci: version bump"

            git push https://github.com/AnantLuthra/snippet-vault-app.git HEAD:master
        '''
    }
}

return this



// def buildImage() {
//     echo "Building the docker image..."
//     withCredentials([usernamePassword(credentialsId: 'ecr-credentials', passwordVariable: 'PASSWORD', usernameVariable: 'USERNAME')]) {
//         sh "docker build -t ${DOCKER_REPO}:${IMAGE_NAME} ."
//         sh "echo $PASSWORD | docker login -u $USERNAME --password-stdin ${DOCKER_REPO_SERVER}"
//         sh "docker push ${DOCKER_REPO}:${IMAGE_NAME}"
//     }
// }

// def deployApp() {
//     echo "Deploying to eks cluster"
//     sh 'envsubst < kubernetes/deployment.yaml | kubectl apply -f -'
//     sh 'envsubst < kubernetes/service.yaml | kubectl apply -f -'
// }