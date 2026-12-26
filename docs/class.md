# Domain class diagram

```mermaid
classDiagram
    class Workspace {
        +string id
        +number version
    }
    class Session {
        +string id
        +string role
        +datetime expiresAt
    }
    class Patient {
        +string id
        +string name
        +date dateOfBirth
        +string sex
    }
    class Visit {
        +string id
        +string patientId
        +date date
        +string reason
    }
    class ReportTemplate {
        +string id
        +number version
        +fields
    }
    class Report {
        +string id
        +string templateId
        +number templateVersion
        +string status
        +date collectedAt
        +date reportedAt
    }
    class Observation {
        +string fieldId
        +string value
        +string unit
        +string referenceRange
        +string flag
    }
    class Attachment {
        +string id
        +string objectKey
        +string mediaType
    }
    class Draft {
        +string id
        +string rawTranscript
        +string transcript
        +string status
        +string provider
    }
    class Note {
        +string history
        +string findings
        +string assessment
        +string plan
        +string followUp
    }
    class PrescriptionItem {
        +string medication
        +string dose
        +string route
        +string frequency
        +string duration
        +string source
    }
    class AuditEvent {
        +string actor
        +string action
        +datetime at
        +details
    }

    Workspace "1" --> "*" Session
    Workspace "1" --> "*" Patient
    Workspace "1" --> "*" AuditEvent
    Patient "1" --> "*" Visit
    Visit "1" --> "*" Report
    Visit "1" --> "*" Attachment
    Report "*" --> "1" ReportTemplate
    Report "1" --> "*" Observation
    Report "0..1" --> "0..1" Attachment
    Visit "1" --> "*" Draft
    Draft "1" --> "1" Note
    Draft "1" --> "*" PrescriptionItem
    Visit "1" --> "*" Note
    Visit "1" --> "*" PrescriptionItem
    AuditEvent "*" --> "0..1" Visit
```
