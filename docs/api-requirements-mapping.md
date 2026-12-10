# HOSOM HELMS — Phase 1 Backend API Requirements Mapping

**Owner:** Flonicah Phiri — Software Developer  
**Baseline:** HOSOM HELMS SRS v1.0 (August 2026)  
**Frontend:** Next.js App Router (`hosom-frontend`)  
**Backend:** Express 5 + TypeScript + Prisma 7 + MySQL

This document distinguishes APIs implemented in this Phase 1 package from requirements that remain outside the Phase 1 scope or need institutional decisions. The SRS is the requirements authority; a visible frontend screen is not, by itself, proof that a backend workflow is complete.

## 1. SRS role mapping

| Backend role | SRS stakeholder / role |
|---|---|
| `STUDENT` | Student |
| `LECTURER` | Lecturer |
| `SECRETARIAT` | Secretariat / Administrator |
| `FINANCE` | Finance Department |
| `ADMINISTRATION` | Administration Department |
| `HEAD_OF_PROGRAMS` | Head of Programs |
| `HEAD_OF_HOSOM` | HOSOM leadership role used by the frontend; confirm its final authority with management |
| `DIRECTOR` | Director / Chancellor |
| `MEDIA` | ICT / Media Team |
| `SYSTEM_ADMIN` | System Administrator |

`HEAD_OF_HOSOM` is present in the supplied application but is not separately named in the SRS role list. Its permissions should be approved by HOSOM management before production.

## 2. Frontend → API → MySQL mapping

| Frontend screen / workflow | API | Main database entities | Phase 1 status |
|---|---|---|---|
| Login / account security | `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/logout-all`, `GET /api/auth/me`, `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:sessionId`, `POST /api/auth/change-password` | `users`, `user_sessions` | Implemented |
| Staff account administration | `POST /api/auth/register`, `GET/POST /api/users`, `GET/PATCH/DELETE /api/users/:id` | `users` | Implemented; staff registration is now admin-protected |
| User self-service profile | `GET/PATCH /api/users/me`, `GET/POST /api/users/me/profile-image` | `users` | All authenticated roles can add missing profile details and replace their image; existing values are read-only |
| Password reset | `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` | `password_reset_tokens`, `users`, `user_sessions` | Token workflow implemented; production email delivery still needs an approved mail provider |
| Student registration / profile | `POST /api/students/register`, `GET/PATCH /api/students/me` | `users`, `student` | Implemented; self-registered students start as `PENDING` |
| Secretariat student administration | `POST/GET /api/students`, `GET/PATCH/DELETE /api/students/:id`, `PATCH /api/students/:id/status` | `users`, `student` | Implemented |
| Programme catalogue / administration | `GET /api/programs`, `GET /api/programs/:id`, `POST /api/programs`, `PATCH /api/programs/:id` | `programs` | Implemented in this update |
| Course catalogue / administration | `GET /api/courses`, `GET /api/courses/:id`, `POST /api/courses`, `PATCH /api/courses/:id` | `courses`, `programs`, `academic_periods` | Implemented in this update |
| Lecturer allocation | `POST /api/courses/:courseId/lecturers`, `DELETE /api/courses/:courseId/lecturers/:lecturerId` | `course_lecturers`, `users`, `courses` | Implemented in this update |
| Student course enrolment | `GET /api/enrollments/me`, `GET /api/enrollments`, `POST /api/enrollments`, `PATCH /api/enrollments/:id`, `GET /api/courses/:courseId/enrollments` | `enrollments`, `student`, `courses`, `academic_periods` | Implemented in this update |
| Course learning materials | `POST/GET /api/materials`, `GET/PATCH/DELETE /api/materials/:id`, `PATCH /api/materials/:id/metadata`, `PATCH /api/materials/:id/status`, `GET/POST /api/courses/:courseId/materials`, `GET/POST /api/courses/:courseId/units` | `learning_materials`, `course_units`, `courses`, `enrollments` | Implemented for metadata/text/URL and access control; binary upload/storage adapter remains pending |
| Assignments | `POST/GET /api/assignments`, `GET/PATCH/DELETE /api/assignments/:id`, `PATCH /api/assignments/:id/status`, `GET/POST /api/courses/:courseId/assignments` | `assignments`, `courses`, `course_lecturers` | Implemented |
| Assignment submissions / marking | `POST /api/assignments/:id/submissions`, `GET /api/assignments/:id/submissions/me`, `GET /api/assignments/:id/submissions`, `GET /api/submissions/:submissionId`, `PATCH /api/submissions/:submissionId/grade`, `PATCH /api/submissions/:submissionId/status` | `assignment_submissions`, `assignments`, `student`, `users` | Implemented workflow foundation |
| Admissions and enrolment workflow | `GET/PATCH /api/admissions/applications`, `GET/POST /api/admissions/selection-batches`, `POST /api/admissions/selection-batches/:batchId/{submit,approval,admit,finalise,notifications,forward-to-enrolment}`, `POST /api/admissions/enrol` | `applications`, `application_reviews`, `admission_selection_batches`, `admission_selections`, `admission_approvals`, `application_notifications`, `student`, `users` | Implemented across Secretariat and Head of Programs workspaces, including individual and bulk candidate admission; Resend sender configuration is required for email delivery |
| Finance fee structures / accounts / categorized receipts | `GET/POST/PATCH /api/payments/fee-structures`, `POST /api/payments/fee-structures/:id/generate-accounts`, `GET /api/payments/fee-accounts`, `GET /api/payments?category=`, `POST /api/payments/fee-accounts/:id/payments` | `fee_structures`, `student_fee_accounts`, `fee_payments`, `fee_receipts`, `student`, `programs`, `academic_periods` | Fee structures have workspace categories; issued receipts snapshot the category for stable categorization and are searchable by category |
| Finance payment register | `GET /api/payments?category=`, `GET /api/requisitions/payments?category=` | `fee_payments`, `fee_receipts`, `requisition_payments`, `requisitions`, `users` | Finance Payments combines student fee payments and paid requisition installments, with category filters and access to requisition payment receipts |
| Finance dashboard | `GET /api/payments/fee-accounts` | `student_fee_accounts`, `fee_structures`, `fee_payments`, `student` | Live billed, collected, outstanding and overdue totals; empty state shown when no accounts exist |
| Finance document archive | `GET/POST /api/finance/documents`, `GET /api/finance/documents/:id/download`, `POST /api/finance/documents/:id/{archive,restore}` | `finance_documents`, `users`, local upload storage | Implemented; categorized upload, search, archive/restore and authenticated downloads are Finance/System Admin-only |
| Finance analytical reports | `GET /api/finance/reports/:category`, `GET/POST /api/finance/reports` | `fee_payments`, `fee_receipts`, `student_fee_accounts`, `requisitions`, `finance_reports`, `users` | Implemented; reports cover collections, balances, payment methods and paid requisitions; categorized snapshots are retained and exported as CSV/print-to-PDF |
| Student fee statement | `GET /api/payments/my-fee-accounts` | `student_fee_accounts`, `fee_structures`, `fee_payments`, `fee_receipts`, `student` | Implemented; the endpoint derives the student from the authenticated session and returns only their accounts and payment history |
| Requisition workflow | `GET/POST /api/requisitions`, `GET/PATCH /api/requisitions/:id`, `POST /api/requisitions/:id/{submit,director-review,finance-review,documents,payments}` | `requisitions`, `requisition_documents`, `requisition_approval_logs`, `requisition_payments`, `users` | Implemented; requester submits to Director, then Finance reviews and records completed external payments with receipts |
| Secretariat document archive | `GET /api/archive`, `GET /api/archive/:source/:id/download` | `application_documents`, `record_documents`, `requisition_documents`, `requisition_payments`, `applications`, `student`, `records` | Implemented; categorized listing and role-checked downloads include application/enrolment context, institutional records, requisition attachments and payment receipts |
| Secretariat analytics reports | `GET /api/reports/secretariat` | `applications`, `admission_selection_batches`, `student`, `requisitions`, archive document tables | Implemented; live aggregates support date ranges, categorized charts, CSV export and browser print/PDF |
| Institutional announcements and events | `GET/POST /api/communications/announcements`, `POST /api/communications/announcements/from-requisition/:id`, `GET/POST /api/communications/events`, event submit/review/payment/status and receipt-download actions | `announcements`, `announcement_recipients`, `institutional_events`, `event_recipients`, `institutional_event_logs`, `institutional_event_payments` | Implemented; Finance can publish categorized Finance/general announcements to selected audiences; announcements create recipient notifications |
| In-app notifications and Secretariat dashboard | `GET /api/notifications`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`, `GET /api/communications/dashboard` | `in_app_notifications`, applications, students, requisitions, events, announcements | Implemented; notifications are account-scoped and the dashboard uses live counts |
| System liveness / readiness | `GET /health`, `GET /ready` | application process, `users` table connectivity | Implemented |

The frontend still contains local/demo workflow data in some unrelated screens. Authentication, admissions, enrolment, Finance fees/receipts/documents/reports, announcements and notifications are connected to the backend; programme, course, materials and assignment APIs are also available for integration. Do not interpret a populated screen as proof that its data has been persisted to MySQL unless it uses the corresponding API.

## 3. Authorization rules implemented

- Public: health/readiness, programme catalogue, student self-registration, login, password-reset request/confirmation, role list.
- Staff registration: only `SYSTEM_ADMIN` and `ADMINISTRATION` may create staff accounts through `/api/auth/register`; the public endpoint cannot be used to assign a privileged role.
- Student records: student users can read/update their own permitted profile fields. Secretariat/Administration/System Admin manage student records. Lecturer access to an individual student is restricted to students enrolled in at least one course assigned to that lecturer.
- Course setup and lecturer allocation: `SYSTEM_ADMIN`, `HEAD_OF_PROGRAMS`, `ADMINISTRATION`.
- Enrolment administration: `SYSTEM_ADMIN`, `ADMINISTRATION`, `SECRETARIAT`, `HEAD_OF_PROGRAMS`. Students can view only their own enrolments; lecturers can view enrolments for their assigned courses.
- Learning materials: lecturers must be assigned to the course; authorized ICT/Media and academic oversight roles may manage materials. Students only receive published, non-expired material for actively enrolled courses.
- Assignments: lecturers must be assigned to the course; students only see published/closed assignments for actively enrolled courses and can access only their own submissions. Marks and feedback are withheld from the student until the submission reaches `PUBLISHED`.
- Requisitions: Secretariat/Administration can create and submit requests; only the Director can approve, return or reject them; Finance can review approved payment requests and record payments. Requesters can revise drafts and returned requests.
- Announcements: Secretariat/Administration/Finance can publish to active students, active staff, all active users, or explicitly selected active users. Finance announcements have Finance and General categories. Recipients are snapshotted and receive in-app notifications. A non-payment requisition can be announced only after Director approval.
- Events: Secretariat/Administration can plan events. Director approval is conditional; payment-related events route through Finance and require an uploaded receipt for externally completed transfers. Attendee access is limited to the snapshotted recipients.
- Notifications: each authenticated user can only list and mark their own in-app notifications. The Secretariat dashboard endpoint is limited to Secretariat, Administration and System Admin.
- Archive: Secretariat, Administration, Director and System Admin can browse the institutional archive; Finance can browse payment-related requisition files and receipts and manage Finance's categorized documents. Admission, requisition and Finance files use authenticated document routes rather than the generic public upload URL.
- Reports: the Secretariat report endpoint is limited to Secretariat and System Admin. Finance analytics and saved reports are limited to Finance and System Admin.

## 4. Data rules and validation

- User email is normalized and unique; passwords are hashed using bcryptjs.
- JWTs are associated with persisted sessions. Logout revokes the current session; logout-all revokes every active session. The default idle timeout is 30 minutes and can be changed with `SESSION_IDLE_TIMEOUT_MS`.
- Student identifiers are generated as `HOSOM/YYYY/NNN` and protected by a unique database constraint. The generator retries a concurrent generated-ID collision.
- Self-registered student records start in `PENDING`. An authorized staff member must change the status to `ACTIVE` before course enrolment is allowed.
- Duplicate student/course enrolment is prevented by both a service-level conflict response and the database composite unique constraint.
- Request payloads and query parameters are validated with Zod before controller logic runs.
- Requisition payments are capped at the remaining approved amount and updated transactionally. Finance records transfers completed outside HOSOM and must attach a payment receipt; no bank/payment provider is configured to initiate transfers automatically.
- Event payment totals are capped at the approved budget; payments are recorded transactionally with receipts. Events become scheduled after required Director/Finance clearance.
- Errors use the shared JSON envelope with an error code, message and request ID.

## 5. Phase 1 gaps / decisions before production

| Requirement / SRS area | Current position | Follow-up |
|---|---|---|
| Binary file uploads and large media storage (SRS 15, 24, 31) | Finance archive uploads use bounded local storage and authenticated downloads; a cloud storage adapter is not implemented | Select approved object storage and add malware scanning and signed access URLs before production scale-up |
| Password reset email (SRS 9.1) | Reset token creation/validation works; development logs the token; no production email delivery adapter is configured | Connect approved SMTP/provider and use a frontend reset-link flow |
| Fine-grained permissions (SRS 9, 11, 26) | Role-based route middleware is implemented; no configurable permission catalogue/editor | Confirm role-permission matrix and implement database-backed permissions if HOSOM requires per-action overrides |
| Audit trail (SRS 26, 30, 40) | No complete audit-log persistence model/route is wired into this Phase 1 API | Add audit records for login, record changes, approvals, payment changes and permission changes |
| Admission status alignment | Application and selection batch states track review, qualification, approval, finalization, forwarding and enrolment; policy-specific deferred and completed states remain outside this workflow | Confirm whether HOSOM requires additional statuses or workflow transitions |
| Student ID timing | Student accounts and permanent numbers are created when Secretariat completes enrolment after admission confirmation | Review student-number format before production rollout |
| Automated requisition disbursement | No bank/payment provider has been selected or configured. Finance records the external transfer and stores its receipt in HOSOM. | Select an approved bank/provider and supply API credentials, integration documentation and authorization policy before enabling automatic transfers |
| Academic periods | Prisma entity exists; the current Phase 1 update supports period association on courses/enrolments but does not provide full academic-period CRUD | Implement period administration and current-period rules |
| Full database migration history | The supplied migration directory contains only the original users-table migration although the Prisma schema defines the additional Phase 1 entities | Back up the database, generate and review a complete migration from the current schema on the Windows development machine, then test `prisma migrate deploy` against a fresh test database before production |
| Assignments | Create/publish/submit/grade/feedback/status foundation is implemented | Binary submission storage and formal review/approval policy remain to be finalized |
| Frontend integration | Login, session, admissions and enrolment flows call the API; many other portal widgets still use local/demo data | Replace remaining fixtures module-by-module and handle loading, empty and API error states |
| Dashboard aggregates | Secretariat and Finance summaries are connected; other role dashboards still use their existing role-specific implementations | Define and implement additional role metrics as required |

Finance fee accounts, categorized receipts, the Finance document archive and saved analytics, requisition processing, the Secretariat archive, institutional announcements, events and in-app notifications are persisted and connected. Examination, result approval/publication, attendance, certificates and live classes remain outside this workflow scope. Admission email delivery remains handled by its configured Resend integration.

## 6. Verification summary

- Backend production build and Prisma client generation: **passed**.
- Frontend production build: **passed**.
- Focused Finance, communications and requisition validation tests: **13 passed**.
- Finance SQL migrations are included but were **not applied** to a database as part of this change; apply them after reviewing the target database and backing it up.
- Additive requisition and communications migrations: **applied to the configured local `hosom_db` database**; the communications migration creates new tables and widens enums without clearing or seeding records.
- Full MySQL integration tests: **not run** because the dedicated test database previously rejected access to `hosom_test` (P1010).
- Postman verification: use `docs/postman-testing-guide.md` and `postman/HOSOM-HELMS-Phase1.postman_collection.json` after the local database is prepared.

These checks are intentionally reported separately; a successful TypeScript check is not a substitute for a database-backed test or a successful production build.
