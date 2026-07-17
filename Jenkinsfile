pipeline {
    agent any

    // ── Configuration ──────────────────────────────────────────────────────────
    environment {
        IMAGE_NAME     = "mmbl-portal"
        CONTAINER_NAME = "mmbl-portal"
        HOST_PORT      = "4200"

        // Runtime config baked into env.js at container startup (entrypoint.sh)
        // Override these in Jenkins > Manage Jenkins > Credentials / environment
        // if a value differs between branches or environments.
        KEYCLOAK_URL    = "https://keycloak-up.octans.ai"
        KEYCLOAK_REALM  = "mmbl-realm"
        KEYCLOAK_CLIENT = "mmbl-angular"
        API_URL         = "https://k-client.octans.ai/mmbl/api/v1"
        API_BASE_URL    = "https://k-client.octans.ai/mmbl/api/v1"
        MOCK_AUTH       = "false"
    }

    // options {
    //     timestamps()
    //     disableConcurrentBuilds()
    //     buildDiscarder(logRotator(numToKeepStr: '10'))
    // }

    stages {

        stage('Checkout') {
            steps {
                checkout scm
                sh 'git log -1 --oneline'
            }
        }

        stage('Build Docker Image') {
            steps {
                sh """
                    docker build \
                        -t ${IMAGE_NAME}:${BUILD_NUMBER} \
                        -t ${IMAGE_NAME}:latest \
                        .
                """
            }
        }

        stage('Stop Previous Container') {
            steps {
                sh """
                    docker stop ${CONTAINER_NAME} || true
                    docker rm ${CONTAINER_NAME} || true
                """
            }
        }

        stage('Deploy') {
            steps {
                sh """
                    docker run -d \
                        --name ${CONTAINER_NAME} \
                        --restart unless-stopped \
                        -p ${HOST_PORT}:80 \
                        -e KEYCLOAK_URL="${KEYCLOAK_URL}" \
                        -e KEYCLOAK_REALM="${KEYCLOAK_REALM}" \
                        -e KEYCLOAK_CLIENT="${KEYCLOAK_CLIENT}" \
                        -e API_URL="${API_URL}" \
                        -e API_BASE_URL="${API_BASE_URL}" \
                        -e MOCK_AUTH="${MOCK_AUTH}" \
                        ${IMAGE_NAME}:${BUILD_NUMBER}
                """
            }
        }

        stage('Health Check') {
            steps {
                sh """
                    sleep 5
                    curl -sf http://localhost:${HOST_PORT}/ > /dev/null && echo "✅ App is responding" || (echo "❌ App did not respond" && exit 1)
                """
            }
        }

        stage('Cleanup Old Images') {
            steps {
                // Keep the current + previous image, remove older ones to save disk space
                sh """
                    docker image prune -f --filter "label=stage=builder" || true
                    docker images ${IMAGE_NAME} --format "{{.Tag}}" | grep -v -E "^(latest|${BUILD_NUMBER})\$" | sort -rn | tail -n +4 | xargs -r -I {} docker rmi ${IMAGE_NAME}:{} || true
                """
            }
        }
    }

    post {
        success {
            echo "✅ Deployed ${IMAGE_NAME}:${BUILD_NUMBER} successfully — running at port ${HOST_PORT}"
        }
        failure {
            echo "❌ Build or deploy failed — check the stage logs above"
        }
        always {
            sh 'docker image prune -f --filter "dangling=true" || true'
        }
    }
}
