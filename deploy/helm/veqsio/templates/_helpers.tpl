{{- define "veqsio.name" -}}{{ .Release.Name }}{{- end -}}
{{- define "veqsio.labels" -}}
app.kubernetes.io/name: veqsio
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end -}}
{{- define "veqsio.selector" -}}
app.kubernetes.io/name: veqsio
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}
{{/* Rolls the pods when a chart-managed secret value changes (an existingSecret needs a manual rollout restart). */}}
{{- define "veqsio.podAnnotations" -}}
{{- if not .Values.existingSecret }}
annotations:
  checksum/secrets: {{ toJson .Values.secrets | sha256sum }}
{{- end }}
{{- end -}}
{{- define "veqsio.secretName" -}}{{ default (printf "%s-secrets" .Release.Name) .Values.existingSecret }}{{- end -}}
{{- define "veqsio.image" -}}
{{- $tag := .Values.image.tag -}}
{{- if hasPrefix "sha256:" $tag -}}{{ .repo }}@{{ $tag }}{{- else -}}{{ .repo }}:{{ $tag }}{{- end -}}
{{- end -}}
{{/* Environment shared by API, worker and the migration job. */}}
{{- define "veqsio.apiEnv" -}}
- name: NODE_ENV
  value: production
- name: PORT
  value: "3000"
- name: WEB_URL
  value: {{ .Values.publicUrl | quote }}
- name: BASE_URL
  value: {{ .Values.publicUrl | quote }}
- name: TRUSTED_PROXY_HOPS
  value: {{ .Values.trustedProxyHops | quote }}
- name: STORAGE_TYPE
  value: {{ .Values.storage.type | quote }}
- name: STORAGE_ENDPOINT
  value: {{ .Values.storage.endpoint | quote }}
- name: STORAGE_BUCKET
  value: {{ .Values.storage.bucket | quote }}
- name: STORAGE_REGION
  value: {{ .Values.storage.region | quote }}
- name: STORAGE_PUBLIC_URL
  value: {{ .Values.storage.publicUrl | quote }}
- name: SMTP_HOST
  value: {{ .Values.smtp.host | quote }}
- name: SMTP_PORT
  value: {{ .Values.smtp.port | quote }}
- name: SMTP_USER
  value: {{ .Values.smtp.user | quote }}
- name: SMTP_FROM
  value: {{ .Values.smtp.from | quote }}
- name: SMTP_TLS
  value: {{ .Values.smtp.tls | quote }}
{{- range $k, $v := .Values.extraEnv }}
- name: {{ $k }}
  value: {{ $v | quote }}
{{- end }}
{{- range $k := list "DATABASE_URL" "REDIS_URL" "SECRETS_ENCRYPTION_KEY" }}
- name: {{ $k }}
  valueFrom:
    secretKeyRef:
      name: {{ include "veqsio.secretName" $ }}
      key: {{ $k }}
{{- end }}
{{- range $k := list "STORAGE_ACCESS_KEY_ID" "STORAGE_SECRET_ACCESS_KEY" "SMTP_PASS" "METRICS_TOKEN" "VEQSIO_LICENSE_KEY" }}
- name: {{ $k }}
  valueFrom:
    secretKeyRef:
      name: {{ include "veqsio.secretName" $ }}
      key: {{ $k }}
      optional: true
{{- end }}
{{- end -}}
