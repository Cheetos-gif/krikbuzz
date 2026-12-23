{{/*
Small reusable snippets ("named templates"). Other files call them with `include`.
This file produces no Kubernetes objects by itself (files starting with _ never do).
*/}}

{{/* Short name of the chart: "krikbuzz". */}}
{{- define "krikbuzz.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Prefix for every resource name. Kubernetes names max out at 63 characters, hence the trunc.
Release "krikbuzz" gives "krikbuzz"; release "prod" gives "prod-krikbuzz".
*/}}
{{- define "krikbuzz.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/* Chart name and version, used in a label. */}}
{{- define "krikbuzz.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Labels on every object. Call: include "krikbuzz.labels" (dict "ctx" $ "component" "server")
*/}}
{{- define "krikbuzz.labels" -}}
helm.sh/chart: {{ include "krikbuzz.chart" .ctx }}
{{ include "krikbuzz.selectorLabels" . }}
app.kubernetes.io/version: {{ .ctx.Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .ctx.Release.Service }}
{{- end }}

{{/*
Labels a Service / Deployment uses to find its pods. They must never change after the first install
(Kubernetes forbids editing a Deployment's selector), so only stable values go here.
*/}}
{{- define "krikbuzz.selectorLabels" -}}
app.kubernetes.io/name: {{ include "krikbuzz.name" .ctx }}
app.kubernetes.io/instance: {{ .ctx.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end }}

{{/* Name of the ServiceAccount the pods run as. */}}
{{- define "krikbuzz.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "krikbuzz.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/* Image reference. Call: include "krikbuzz.image" (dict "ctx" $ "image" .Values.server.image) */}}
{{- define "krikbuzz.image" -}}
{{- printf "%s:%s" .image.repository (default .ctx.Chart.AppVersion .image.tag) }}
{{- end }}

{{/* Names of the objects, in one place so every file agrees. */}}
{{- define "krikbuzz.serverName" -}}{{ include "krikbuzz.fullname" . }}-server{{- end }}
{{- define "krikbuzz.webName" -}}{{ include "krikbuzz.fullname" . }}-web{{- end }}
{{- define "krikbuzz.postgresName" -}}{{ include "krikbuzz.fullname" . }}-postgres{{- end }}

{{/* Secret the server reads: yours (existingSecret) or the one this chart creates. */}}
{{- define "krikbuzz.serverSecretName" -}}
{{- default (include "krikbuzz.serverName" .) .Values.secrets.existingSecret }}
{{- end }}

{{/* Secret holding the bundled Postgres password: yours or the one this chart creates. */}}
{{- define "krikbuzz.postgresSecretName" -}}
{{- default (include "krikbuzz.postgresName" .) .Values.postgres.auth.existingSecret }}
{{- end }}

{{/*
Pick a secret value that stays the same across upgrades.
 1. If you gave a value, use it.
 2. Else, if the Secret already exists in the cluster, reuse what is stored there (`lookup` reads the
    live cluster). This is what stops a `helm upgrade` from inventing a new password/JWT key and
    logging everybody out.
 3. Else generate random letters and digits (first install only).
`helm template` has no cluster to look at, so it always shows a fresh random value; that is expected.
Call: include "krikbuzz.stableValue" (dict "ctx" $ "secretName" "x" "key" "K" "value" .Values.x "length" 48)
*/}}
{{- define "krikbuzz.stableValue" -}}
{{- if .value }}
{{- .value }}
{{- else }}
{{- $existing := lookup "v1" "Secret" .ctx.Release.Namespace .secretName }}
{{- if and $existing $existing.data (hasKey $existing.data .key) }}
{{- index $existing.data .key | b64dec }}
{{- else }}
{{- randAlphaNum (int .length) }}
{{- end }}
{{- end }}
{{- end }}

{{/* Host and port the init container waits for. Empty host = nothing to wait for. */}}
{{- define "krikbuzz.dbWaitHost" -}}
{{- if .Values.postgres.enabled }}{{ include "krikbuzz.postgresName" . }}{{ else }}{{ .Values.externalDatabase.host }}{{ end }}
{{- end }}
{{- define "krikbuzz.dbWaitPort" -}}
{{- if .Values.postgres.enabled }}5432{{ else }}{{ .Values.externalDatabase.port }}{{ end }}
{{- end }}

{{/*
Checks that run while rendering. `fail` stops Helm with our message before anything is created.
*/}}
{{- define "krikbuzz.validate" -}}
{{- if gt (int .Values.server.replicaCount) 1 }}
{{- fail "server.replicaCount must be 1: the match simulator runs inside the server process, so a second copy would run a second simulator and the demo match would play at double speed. Multiple replicas become possible only after Redis support exists." }}
{{- end }}
{{- if and (not .Values.postgres.enabled) (not .Values.secrets.existingSecret) (not .Values.externalDatabase.url) }}
{{- fail "postgres.enabled is false, so give the server a database: set externalDatabase.url, or secrets.existingSecret (a Secret that has a DATABASE_URL key)." }}
{{- end }}
{{- if and .Values.ingress.enabled (not .Values.ingress.host) }}
{{- fail "ingress.enabled is true but ingress.host is empty: set ingress.host to your public hostname, e.g. krikbuzz.example.com." }}
{{- end }}
{{- end }}
