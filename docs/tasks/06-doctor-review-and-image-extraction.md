# 06 Compact doctor review and image extraction

## Implemented

- Keep patient identity and dictation controls visible while scrolling. Keep the current visit open when revealing previous visits and trends beneath it.
- Show the draft note in an editable table and put each suggested medication in one editable row. Preserve the source excerpt and independent note and prescription decisions.
- Separate symptoms, findings and history. Show captured medication values in the prescription table and provide an Add medication action for manual entry. Show Bedrock wording suggestions and retain the original transcript when a doctor chooses to redraft.
- Draft automatically when a recording ends or a sample loads. Append additional recordings to the same transcript and carry clinician edits and manual medication rows into the refreshed draft.
- Recognize fillers and a restarted drug name in a clear current prescription order. Keep unclear symptom and vital-sign wording available for clinician review.
- Keep the editable note and prescription draft directly below the transcript in a 60/40 desktop grid alongside patient history and results.
- Generate a bullet history briefing on visit open. Retrieve source IDs within the active patient and workspace. Display trusted source values and dated citation links that open the original entry.
- Preview source report images from the doctor view. Include original fictional lipid, renal, and ECG written-report images in the seed cases.
- Let the lab assistant select a report template, choose a PNG, JPEG, or WebP, extract visible observations through NVIDIA NIM, check the image, and save corrections. Keep manual report entry available.
- Support mock, off, and NVIDIA extraction modes. Configure provider keys and settings through the server environment and deployment parameters. See [AWS and NVIDIA configuration](../aws-configuration.md).

## Acceptance and follow-up

- [x] Verify all four roles, table edits, prescription review, cited next-visit history, sticky controls, and mobile layout in Chromium.
- [x] Verify report image preview and workspace-scoped extraction using fake cases.
- [x] Verify provider request shape and rejection of unsupported output with a mocked API.
- [ ] Verify real NVIDIA access, model output and latency using a fictional report in the configured account.
- [ ] Verify live Amazon Transcribe and Bedrock from the deployed ECS HTTPS URL.
