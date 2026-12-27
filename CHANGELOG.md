# Changelog

## 2026-12-27

- Retired the Lambda deployment template and packaging script. ECS Express Mode is the deployment path for the demo.
- Configured the legacy CloudFront distribution with a custom ACM certificate, TLS 1.2 minimum, and a WAF v2 web ACL.
- Enabled customer-managed S3 encryption in both AWS templates and removed npm from the production container.
- Upgraded Vite to the patched 7.3.8 release and made the CI container readiness check retry startup connection resets.
- Improved draft extraction for spoken prescription fillers and restarted medication names while preserving unclear symptom wording for review.
- Set the transcript and patient history columns to a 60/40 split. Prescription rows show the captured values, with manual rows added only on request.
- Moved the editable visit note and prescription draft directly below the transcript in the doctor workspace's left column.
- Populate the visit fields and prescription table automatically after recording or loading the sample. Appending a recording updates the draft and preserves clinician edits and manual medication rows.
- Split Symptoms from Findings in visit notes. Recognize explicit spoken prescriptions and clear spoken dose quantities in the local formatter. Keep a manual medication row available when extraction returns none, and show Bedrock wording suggestions for confirmation before redrafting.
- Enabled optional Amazon Transcribe for local previews with file storage and an existing AWS CLI profile.
- Added a local NVIDIA credential check against the fictional lipid report. The checker distinguishes service unavailability from authentication errors.
- Configured GitHub Actions to publish the tested image to GitHub Container Registry. ECS can pull it by digest using a scoped registry secret.
- Made ECS Express Mode the default deployment for the interactive app. It runs the frontend and backend together on HTTPS with at least one continuously running task, shared record storage, and a readiness endpoint.

- Replaced stacked dictation review inputs with an editable note table and a prescription grid. The prescription grid keeps transcript evidence and independent approval.
- Kept the patient banner and recording, sample, and draft controls visible while scrolling. Moved the visit timeline and measurement trends below the current visit.
- Added an automatic patient history briefing with dated links to the exact source note, prescription, or result. Bedrock selects and ranks the source records when configured.
- Added three original fictional report images and inline preview for PNG, JPEG, and WebP attachments. The Lab Assistant can obtain editable lab field suggestions from NVIDIA NIM and compare them to the image before saving.
- Added environment and SAM settings for image extraction, model selection, mock report images, and automatic history. Documented AWS CLI sign-in, runtime IAM permissions, and NVIDIA key setup. Added tests for image authorization, schema validation, and the compact doctor workflow.

## 2026-12-26

- Created the four-role hypertension follow-up demo, report templates, AWS deployment package, and CI checks.
