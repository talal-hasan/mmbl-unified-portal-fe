pipeline {
  agent {
    kubernetes {
      yaml """
        apiVersion: v1
        kind: Pod
        spec:
          containers:
          - name: kaniko
            image: gcr.io/kaniko-project/executor:debug
            command:
            - /busybox/cat
            tty: true
            resources:
              requests:
                cpu: "500m"
                memory: "1Gi"
                ephemeral-storage: "4Gi"
              limits:
                cpu: "1500m"
                memory: "3Gi"
                ephemeral-storage: "8Gi"
          - name: git
            image: alpine/git
            command:
            - cat
            tty: true
            resources:
              requests:
                cpu: "100m"
                memory: "128Mi"
                ephemeral-storage: "256Mi"
              limits:
                cpu: "250m"
                memory: "256Mi"
                ephemeral-storage: "512Mi"
      """
    }
  }

  environment {
    HARBOR_REGISTRY      = 'harbor-up.octans.ai/k-frontend'
    // Push goes straight to Harbor's in-cluster core service, bypassing the
    // external ingress (same body-size-limit workaround as mmbl-ocrworker).
    HARBOR_PUSH_HOST     = 'harbor-core.harbor.svc.cluster.local:80'
    HARBOR_PUSH_REGISTRY = "${HARBOR_PUSH_HOST}/k-frontend"
    IMAGE_NAME           = 'mmbl-portal'
    IMAGE_VERSION        = "1.0.${BUILD_NUMBER}"
    FULL_IMAGE           = "${HARBOR_REGISTRY}/${IMAGE_NAME}:${IMAGE_VERSION}"
    PUSH_IMAGE           = "${HARBOR_PUSH_REGISTRY}/${IMAGE_NAME}:${IMAGE_VERSION}"
    REGISTRY_CREDENTIAL  = 'harborCredentials-fe'
    // ── TODO: confirm this GitOps repo exists — create it if not ──────────────
    GITOPS_REPO          = 'https://gitea-up.octans.ai/k-client/mmbl-gitops-fe.git'
    GIT_CREDENTIALS_ID   = 'gitea-credentials'
  }

  stages {

    stage('Checkout') {
      steps {
        git branch: 'deploy',
            credentialsId: "${GIT_CREDENTIALS_ID}",
            url: 'https://gitea-up.octans.ai/k-client/mmbl-unified-portal-fe.git'
      }
    }

    stage('Build and Push Image') {
      steps {
        withCredentials([usernamePassword(
          credentialsId: "${REGISTRY_CREDENTIAL}",
          usernameVariable: 'HARBOR_USERNAME',
          passwordVariable: 'HARBOR_PASSWORD'
        )]) {
          container('kaniko') {
            sh """
              mkdir -p /kaniko/.docker
              AUTH=\$(echo -n \${HARBOR_USERNAME}:\${HARBOR_PASSWORD} | base64 | tr -d '\\n')
              echo '{"auths":{"harbor-up.octans.ai":{"auth":"'"\${AUTH}"'"},"'"${HARBOR_PUSH_HOST}"'":{"auth":"'"\${AUTH}"'"}}}' > /kaniko/.docker/config.json

              /kaniko/executor \
                --context=${WORKSPACE} \
                --dockerfile=${WORKSPACE}/Dockerfile \
                --destination=${PUSH_IMAGE} \
                --destination=${HARBOR_PUSH_REGISTRY}/${IMAGE_NAME}:latest \
                --insecure-registry=${HARBOR_PUSH_HOST} \
                --skip-tls-verify
            """
          }
        }
      }
    }

    stage('Update GitOps Repo') {
      steps {
        withCredentials([usernamePassword(
          credentialsId: "${GIT_CREDENTIALS_ID}",
          usernameVariable: 'GIT_USER',
          passwordVariable: 'GIT_PASS'
        )]) {
          container('git') {
            script {
              def encodedUser = URLEncoder.encode(GIT_USER, 'UTF-8')
              def encodedPass = URLEncoder.encode(GIT_PASS, 'UTF-8')
              def GITEA_URL = "https://${encodedUser}:${encodedPass}@gitea-up.octans.ai/k-client/mmbl-gitops-fe.git"

              sh """
                rm -rf mmbl-gitops-fe
                git clone -b main ${GITEA_URL} mmbl-gitops-fe
                cd mmbl-gitops-fe
                git config user.email "jenkins@octans.ai"
                git config user.name "jenkins"

                sed -i 's|image: .*mmbl-portal:.*|image: ${FULL_IMAGE}|g' \
                  dev/mmbl-portal/deployment.yaml

                git add .
                if git diff --cached --quiet; then
                  echo 'No changes to commit'
                else
                  git commit -m "Update mmbl-portal image to ${IMAGE_VERSION}"
                  git push ${GITEA_URL}
                fi
              """
            }
          }
        }
      }
    }
  }

  post {
    always {
      echo "Pipeline finished — build #${BUILD_NUMBER}"
    }
    success {
      echo "✅ Image ${FULL_IMAGE} pushed and GitOps repo updated."
    }
    failure {
      echo "❌ Pipeline failed. Check the stage logs above."
    }
  }
}
