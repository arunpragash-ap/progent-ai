# OPD visit sequence

```mermaid
sequenceDiagram
    actor Admin
    actor Lab
    actor Doctor
    actor Developer
    participant UI as Browser
    participant API as Workspace API
    participant DB as Record store
    participant S3 as Attachment store
    participant STT as Amazon Transcribe
    participant FM as Amazon Bedrock

    Admin->>UI: Register fictional patient and open visit
    UI->>API: Create patient and visit
    API->>DB: Persist demographics and visit
    Lab->>UI: Choose patient, visit and report template
    opt Report attachment
        UI->>API: Upload PDF or image
        API->>S3: Store under generated object key
        API->>DB: Store attachment metadata
    end
    UI->>API: Save validated observations
    API->>DB: Store report and audit event
    Doctor->>UI: Open visit
    UI->>API: Load visit and patient history
    API->>DB: Retrieve approved context and current results
    API-->>UI: Source-linked briefing data
    Doctor->>UI: Record short dictation or paste transcript
    opt Recorded clip
        UI->>API: Submit PCM clip
        API->>STT: Stream PCM frames
        STT-->>API: Final transcript segments
        API-->>UI: Editable transcript
    end
    UI->>API: Request draft from current transcript
    API->>FM: Request draft arguments and evidence references
    FM-->>API: Return proposed fields
    API->>DB: Record draft and model trace
    API-->>UI: Validated draft and warnings
    Doctor->>UI: Edit and approve or discard
    UI->>API: Submit review decision
    API->>DB: Persist approved fields and audit event atomically
    Developer->>UI: Inspect synthetic audit trail
    UI->>API: Read workspace audit
    API-->>UI: Transcript, draft, edits and outcome
```
