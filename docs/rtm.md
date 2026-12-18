# Requirements Traceability Matrix (RTM) · DevTrack · AGL-10.3

Maps every functional requirement in SRS §3 (36 FRs) to the BRD success criteria (SRS §8.1), the demo scenarios (SRS §8.2) and the test cases that cover it. Test cases come from AGL-02.5 (data-integrity cases), AGL-05.4 (login screen cases in login-screen-test-cases.md), AGL-06.6 (auth API cases in auth-api-test-cases.md), AGL-08.6 (user administration cases in user-admin-test-cases.md), AGL-11.4 (project and membership cases in project-test-cases.md), AGL-15.2 (issue screen cases in issue-screens-test-cases.md), AGL-10.4 (k6 scenarios) and TC-AGL-02.3-01 and TC-AGL-02.3-02 (sample cases in AGL-10.2.test-case-template.md).

Test Status: **Passed** = the cases cover the FR and passed. **Passed (partial)** = the cases passed but cover only some of the FR's scenarios. **(not run)** after a test case ID means that case was not run. **Not run** = test cases exist and cover the FR. **Not run (partial)** = test cases cover only some of the FR's scenarios. **No test case yet** = no test case covers the FR so far. **(passed)** after a test case ID means that case was run and passed (database level, build b39cc64); the other cases of the row are still not run. **(weak fit)** after a test case ID means the case mainly covers another requirement and only touches this FR.

| FR ID | Requirement | Priority | BRD Success Criterion (§8.1) | BRD Demo Scenario (§8.2) | Test Case ID | Test Status |
|---|---|---|---|---|---|---|
| FR-AUTH-01 | Login and logout | MUST |  |  | TC-AGL-05.4-01 to 05; TC-AGL-05.4-14 (not run); TC-AGL-05.4-15 (not run); TC-AGL-05.4-26; TC-AGL-06.6-01 to 07; TC-AGL-06.6-09 to 14; TC-AGL-06.6-30 (not run); TC-AGL-08.6-26 | Passed (partial): "sees his projects" and logout on the screen are not covered (the logout API is: TC-AGL-06.6-14). AGL-05.4 runs 1 and 2, master c1b0396. AGL-06.6 runs 4 and 5, master 50d1ea1 and 06d8b12. AGL-08.6 run 1, master 8be0fbd |
| FR-AUTH-02 | User administration | MUST |  |  | TC-AGL-05.4-06; TC-AGL-05.4-25 (not run); TC-AGL-05.4-26; TC-AGL-06.6-08; TC-AGL-06.6-16; TC-AGL-08.6-01 to 10; TC-AGL-08.6-11 (not run); TC-AGL-08.6-12 to 16; TC-AGL-08.6-22 to 24; TC-AGL-08.6-27 to 36; TC-AGL-08.6-38 (not run) | Passed (partial): create, role, first-login password, deactivate and reactivate are covered; that issues, comments and activity still show a deactivated user's name is not (TC-AGL-08.6-38, those screens are not built). AGL-05.4 runs 1 and 2, master c1b0396. AGL-06.6 runs 4 and 5, master 50d1ea1 and 06d8b12. AGL-08.6 run 1, master e8a19c9 to f33c00a |
| FR-AUTH-03 | Profile and password | MUST |  |  | TC-AGL-08.6-24 (weak fit); TC-AGL-08.6-25 (weak fit); TC-AGL-08.6-37 (not run) | Passed (partial): only that a signed-in user can change the password through the API. A wrong current password (400 CURRENT_PASSWORD_WRONG), changing the display name and a password change on the screen are not covered. AGL-08.6 run 1, master 8be0fbd |
| FR-AUTH-04 | Failed-login lockout | SHOULD |  |  | TC-AGL-05.4-24; TC-AGL-06.6-26; TC-AGL-06.6-27; TC-AGL-06.6-31 (not run) | Passed. AGL-05.4 run 3, master 4f18b53. AGL-06.6 run 4, master 50d1ea1 |
| FR-PRJ-01 | Create a project | MUST |  | Rahim creates project ECOM and adds 4 members | TC-AGL-02.5-20; TC-AGL-02.5-21; TC-AGL-02.5-23; TC-AGL-11.4-01 to 14; TC-AGL-11.4-42 | Passed (partial): create on the API passed on staging (AGL-11.4 run 1, Dec 10, 2026, master f8de041); the screen (42) passed in AGL-11.4 run 3 (Dec 11, 2026, master 6376d25); the TC-AGL-02.5 cases are not run |
| FR-PRJ-02 | Edit and archive a project | MUST |  |  | TC-AGL-02.5-22; TC-AGL-02.5-24; TC-AGL-11.4-22 to 30; TC-AGL-11.4-31 (not run); TC-AGL-11.4-45 | Passed (partial): edit, fixed key and archive passed on staging (AGL-11.4 run 2, Dec 11, 2026, master f731f75); the screen (45) passed in AGL-11.4 run 3; the TC-AGL-02.5 cases and issues in an archived project (31) are not run |
| FR-PRJ-03 | Manage members | MUST |  | Rahim creates project ECOM and adds 4 members | TC-AGL-11.4-17; TC-AGL-11.4-32 to 38; TC-AGL-11.4-39 (not run); TC-AGL-11.4-40; TC-AGL-11.4-45 | Passed (partial): adding, listing and removing members passed on staging (AGL-11.4 runs 1 and 2, Dec 10 and 11, 2026); the screen (45) passed in AGL-11.4 run 3; unassigning issues on removal (39) is not run |
| FR-PRJ-04 | Project-level access | MUST | Authorization |  | TC-AGL-02.5-04; TC-AGL-02.5-06; TC-AGL-11.4-15 to 18; TC-AGL-11.4-21 (not run); TC-AGL-11.4-41; TC-AGL-11.4-44 | Passed (partial): list and detail access passed on staging (AGL-11.4 run 1, Dec 10, 2026); the screens (41, 44) passed in AGL-11.4 run 3 (Dec 11, 2026); issue URLs (21) are not run |
| FR-ISS-01 | Create an issue | MUST |  | Rahim creates ECOM-101 and a task | TC-AGL-02.5-07; TC-AGL-02.5-08; TC-AGL-13.2-01 to 04; TC-AGL-13.2-09 (not run); TC-AGL-15.2-01 to 03 (not run); TC-AGL-15.2-12 (not run) | Passed (partial): consecutive keys, parallel creates and no gap after a failure passed; create through the API (TC-AGL-13.2-09) waits for AGL-14. AGL-13.2 run 1 local master 59535e9, run 2 staging master d52b5ec |
| FR-ISS-02 | Edit an issue safely | MUST | No lost updates |  | TC-AGL-02.3-02 (passed); TC-AGL-10.4-04; TC-AGL-10.4-05; TC-AGL-10.4-06; TC-AGL-02.5-29; TC-AGL-02.5-30; TC-AGL-02.5-31; TC-AGL-02.5-32 | Not run |
| FR-ISS-03 | Rank the backlog | MUST |  |  |  | No test case yet |
| FR-ISS-04 | Single assignee and reassignment history | MUST |  |  | TC-AGL-02.5-09; TC-AGL-02.5-42; TC-AGL-02.5-43; TC-AGL-02.5-44 | Not run |
| FR-ISS-05 | Story points | MUST |  |  | TC-AGL-02.5-10; TC-AGL-02.5-11 | Not run |
| FR-ISS-06 | Search, filter and paginate | MUST | Search and filters |  | TC-AGL-02.5-05 | Not run (partial) |
| FR-ISS-07 | Issue detail | MUST |  |  | TC-AGL-15.2-07 to 09 (not run); TC-AGL-15.2-18 (not run) | Not run: detail page fields and bug details (AGL-15.2, issue-screens-test-cases.md); the activity list (09) and comments and linked bugs (18) wait for later tasks |
| FR-BUG-01 | Report a bug | MUST |  | Hasan logs a bug and links it to the story | TC-AGL-15.2-04 to 06 (not run); TC-AGL-15.2-08 (not run) | Not run (AGL-15.2, issue-screens-test-cases.md) |
| FR-BUG-02 | Link a bug to a story | MUST |  | Hasan logs a bug and links it to the story | TC-AGL-02.5-19 | Not run |
| FR-BUG-03 | Defect lifecycle and verification | MUST |  | Hasan logs a bug and links it to the story |  | No test case yet |
| FR-SPR-01 | Create a sprint | MUST |  |  | TC-AGL-02.5-27; TC-AGL-02.5-28; TC-AGL-02.5-36 | Not run |
| FR-SPR-02 | Plan sprint content | MUST |  | Rahim plans and starts Sprint 1 | TC-AGL-02.5-15; TC-AGL-02.5-16; TC-AGL-02.5-27 | Not run (partial) |
| FR-SPR-03 | Start a sprint, one active per project | MUST | One active sprint | Rahim plans and starts Sprint 1; Two managers start different sprints at once | TC-AGL-02.3-01 (passed); TC-AGL-10.4-01; TC-AGL-10.4-02; TC-AGL-10.4-03; TC-AGL-02.5-01; TC-AGL-02.5-02; TC-AGL-02.5-26; TC-AGL-02.5-27; TC-AGL-02.5-37 | Not run |
| FR-SPR-04 | Close a sprint | MUST |  | Sprint closes with unfinished work | TC-AGL-02.5-14; TC-AGL-10.4-13; TC-AGL-02.5-27; TC-AGL-02.5-38 | Not run |
| FR-SPR-05 | Sprint history | MUST |  | Sprint closes with unfinished work | TC-AGL-02.5-25 (weak fit); TC-AGL-02.5-14 | Not run (partial) |
| FR-SPR-06 | Scope change during a sprint | SHOULD |  |  | TC-AGL-02.5-13 | Not run (partial) |
| FR-BRD-01 | Board view | MUST |  |  |  | No test case yet |
| FR-BRD-02 | Validated transitions | MUST | Workflow integrity | Karim moves ECOM-101; invalid jump blocked | TC-AGL-02.5-03; TC-AGL-10.4-09; TC-AGL-10.4-10; TC-AGL-10.4-11; TC-AGL-02.5-33; TC-AGL-02.5-34 | Not run (partial) |
| FR-BRD-03 | Board filters | MUST |  |  |  | No test case yet |
| FR-COL-01 | Comments | MUST |  |  | TC-AGL-02.5-04 | Not run (partial) |
| FR-COL-02 | Edit own comment | MUST |  |  |  | No test case yet |
| FR-ACT-01 | Record every key change | MUST | Traceability | Rahim opens the history of a changed priority | TC-AGL-10.4-04; TC-AGL-10.4-06; TC-AGL-10.4-09; TC-AGL-02.5-29; TC-AGL-02.5-33; TC-AGL-02.5-43; TC-AGL-13.2-01; TC-AGL-13.2-05; TC-AGL-13.2-07; TC-AGL-13.2-10 (not run) | Passed (partial): creation and the five field changes are recorded with who, what and when; reading the history (TC-AGL-13.2-10) waits for AGL-14. AGL-13.2 run 1 local master 59535e9, run 2 staging master d52b5ec |
| FR-ACT-02 | Immutable history | MUST | Traceability |  | TC-AGL-02.5-17; TC-AGL-02.5-18; TC-AGL-13.2-08 | Failed: on staging the application database user can change and delete history (TC-AGL-13.2-08, run 2, master d52b5ec); it is refused locally (run 1). No API can change it (TC-AGL-02.5-17) and database user refused (TC-AGL-02.5-18) are not yet recorded; TC-AGL-13.2-08 covers the 02.5-18 steps |
| FR-RPT-01 | Burndown chart | MUST | Burndown accuracy |  | TC-AGL-10.4-09; TC-AGL-10.4-11; TC-AGL-10.4-12; TC-AGL-10.4-08 (weak fit); TC-AGL-02.5-12; TC-AGL-02.5-35 | Not run (partial) |
| FR-RPT-02 | Sprint report | MUST | Reporting |  | TC-AGL-02.5-13 | Not run (partial) |
| FR-RPT-03 | Management dashboard | MUST | Reporting |  |  | No test case yet |
| FR-RPT-04 | Dashboard filters | MUST | Reporting |  |  | No test case yet |
| FR-RPT-05 | Workload per member | MUST | Reporting |  |  | No test case yet |

Sprint delete cases TC-AGL-02.5-39, 40, 41 cover SRS §4.2 only; no FR covers sprint deletion.

Login screen cases TC-AGL-05.4-07 to 13, 16 to 23 and 27 to 30 cover the AGL-05 acceptance criteria, SRS §1.3, §5.4, NFR-SEC or decisions by QA 2; no FR covers them.

User administration cases TC-AGL-08.6-17 to 21 cover SRS §1.3 and NFR-SEC-03 (role check on every endpoint), and TC-AGL-08.6-39 covers staging (passed, run 2, Dec 9, 2026, staging from master 96adc82); no FR covers them.

Summary: 36 of 36 FRs have a row. 11 are covered, 14 are partly covered and 11 have no test case yet. The Performance and Delivery criteria in SRS §8.1 map only to NFRs (NFR-PERF, NFR-OPS), so they do not appear in this FR matrix.
