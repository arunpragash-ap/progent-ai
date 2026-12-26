# OPD workflow

```mermaid
flowchart TD
    Login["Choose a demo role and sign in"] --> Role{"Role"}
    Role -->|Admin| Register["Register a patient and open visit"]
    Role -->|Lab assistant| Patient["Verify patient and visit"]
    Patient --> Template["Select report template"]
    Template --> Results["Enter values, intervals, flags and optional source attachment"]
    Results --> ResultReview{"Entry passes validation?"}
    ResultReview -->|Edit| Results
    ResultReview -->|Save| Stored["Current results available on the visit"]
    Role -->|Doctor| Open["Open current visit"]
    Stored --> Open
    Open --> Brief["Review current results and previous approved plan"]
    Brief --> Dictate["Dictate or paste current recap"]
    Dictate --> Draft["Generate and validate draft"]
    Draft --> Review{"Review note and prescription independently"}
    Review -->|Edit| Review
    Review -->|Discard| Audit["Record review outcome"]
    Review -->|Approve| Save["Save approved note and any approved prescription"]
    Save --> Audit
    Save --> Next["Load approved record at the next visit"]
    Role -->|Developer| AuditView["Inspect transcript, model output and approved revision"]
    Audit --> AuditView
```
