# AGL-14.4: Issue API test cases and run

Test cases for creating, viewing and editing issues through the API in DevTrack, written by QA 2 (Sanzida Khan Mitu) for task AGL-14.4. Parent story AGL-14 is Kazi bhai's (QA 1); QA 2 is doing it on his behalf. Reviewed by Any Acharjee.

Scope: AGL-14.1 (create, POST /projects/{key}/issues), AGL-14.2 (view, GET /issues/{key} and /issues/{key}/activity) and AGL-14.3 (edit, PATCH /issues/{key}).

Requirements covered: FR-ISS-01, FR-ISS-02, FR-ISS-04, FR-ISS-05, FR-ISS-07, FR-BUG-01, FR-ACT-01, FR-ACT-02, BR-03, BR-04, BR-06, BR-07, BR-15, §1.3, §2.2, §5.3.

Seed data (credentials supplied separately):

| User | Role | In the test project |
| --- | --- | --- |
| rahim@devtrack.local | Project Manager | Manager |
| karim@devtrack.local | Team Member | Member |
| nila@devtrack.local | Team Member | Member |
| hasan@devtrack.local | Team Member | Not a member |
| admin@devtrack.local | Admin | Not a member |

Projects cannot be deleted, so every run makes two new projects as Rahim: QAISS<xyz> (Karim and Nila added) and QAISA<xyz> (archived after its first issue is made), where <xyz> is three random letters. Below they are written QAISS and QAISA. Issues are numbered from 1 in each new project.

API paths in this file are relative to /api/v1 (SRS §5.3). Errors are Problem Details (RFC 9457) with a `code` and a `requestId`. Every PATCH on an issue sends If-Match: "<version>" unless the case says otherwise.

Where the expected results come from: only the SRS and the ticket text. The build is only used to decide how to run a step.

Labels used in this file:

- **(inferred)**: the SRS does not say exactly what is returned; taken from a related section.
- **(design choice)**: not in the SRS; decided in the AGL-14 build. Recorded, not raised as a bug.

| Test Case ID | Module | Test Case Title | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Test Result (Pass/Fail) | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TC-AGL-14.4-01 | Create issue (API) | Verify that a project manager can create a Story with all fields | Signed in as Rahim; QAISS is new | 1. POST /projects/QAISS/issues with the test data. 2. GET /issues/QAISS-1. 3. GET /issues/QAISS-1/activity. | Build: master 92c283a (staging). type STORY, title "Customer can save a cart", description "As a customer I can save my cart", priority HIGH, storyPoints 5, assigneeId Karim | 1. 201 with key QAISS-1, status TO_DO, no sprint (backlog), every field saved, reporter Rahim, ETag "1". 2. 200 with the same data. 3. One CREATED row by Rahim. | Run 1: create 201 key QAISS-1; status TO_DO, sprint null; fields saved: priority HIGH, points 5, assignee Karim Hossain, reporter Rahim Ahmed; ETag "1"; detail 200; history: CREATED. | Pass | FR-ISS-01, FR-ACT-01. ETag on create (inferred from §5.3 "responses carry ETag"). |
| TC-AGL-14.4-02 | Create issue (API) | Verify that a team member can create a Task and the key is the next number | Case 01 done; signed in as Karim | POST /projects/QAISS/issues. | Build: master 92c283a (staging). type TASK, title "Set up email templates" | 201 with key QAISS-2, priority MEDIUM (default), reporter Karim. | Run 1: Karim create 201 key QAISS-2; type TASK, priority MEDIUM; reporter Karim Hossain. | Pass | FR-ISS-01: any member creates. |
| TC-AGL-14.4-03 | Create issue (API) | Verify that an issue without a title is refused naming "title" and uses no number | Case 02 done; signed in as Rahim | 1. POST with no title. 2. POST with a blank title. 3. POST a valid Task. | Build: master 92c283a (staging). 1. type STORY. 2. title "   ". 3. title "After the refused ones" | 1 and 2. 422 VALIDATION_FAILED, field "title". 3. 201 with key QAISS-3: no number was used up. | Run 1: no title 422 VALIDATION_FAILED field title; blank title 422 field title; next create 201 key QAISS-3. | Pass | FR-ISS-01 scenario "Missing title"; BR-05 no gaps. |
| TC-AGL-14.4-04 | Create issue (API) | Verify that a member can report a Bug with all bug fields | Case 03 done; signed in as Rahim | 1. POST /projects/QAISS/issues with the test data. | Build: master 92c283a (staging). type BUG, title "Duplicate registration allowed", environment "Staging, Chrome 130", stepsToReproduce, expectedResult, actualResult, severity MAJOR, priority HIGH, assigneeId Karim | 201 with key QAISS-4 and the five bug fields saved; priority HIGH; assignee Karim. | Run 1: bug 201 key QAISS-4; bug details: severity MAJOR, environment "Staging, Chrome 130"; priority HIGH, assignee Karim Hossain. | Pass | FR-BUG-01 scenario (Hasan in the SRS; Rahim here, because Hasan is the non-member). Bug fields at the top level of the body (design choice). |
| TC-AGL-14.4-05 | Create issue (API) | Verify that a Bug without steps to reproduce or severity is refused naming the missing fields | Signed in as Rahim | POST a Bug with every field except stepsToReproduce and severity. | Build: master 92c283a (staging). As case 04 without the two fields | 422 VALIDATION_FAILED; fields lists stepsToReproduce and severity. Nothing saved. | Run 1: bug without steps and severity 422 VALIDATION_FAILED fields [stepsToReproduce, severity]. | Pass | FR-BUG-01 "naming the missing fields". |
| TC-AGL-14.4-06 | Create issue (API) | Verify that only story points 1, 2, 3, 5, 8, 13, 21 are accepted on create | Signed in as Rahim | POST a Story once per value. | Build: master 92c283a (staging). storyPoints 5, 4, 0, 21 | 5: 201. 4: 422 INVALID_POINTS. 0: 422 INVALID_POINTS. 21: 201. | Run 1: points 5: 201 ; points 4: 422 INVALID_POINTS; points 0: 422 INVALID_POINTS; points 21: 201 . | Pass | FR-ISS-05, BR-07. |
| TC-AGL-14.4-07 | Create issue (API) | Verify that an issue cannot be assigned to someone outside the project | Signed in as Rahim | POST a Task assigned to Hasan. | Build: master 92c283a (staging). assigneeId Hasan | 422 ASSIGNEE_NOT_MEMBER. Nothing saved. | Run 1: assign Hasan (not a member) 422 ASSIGNEE_NOT_MEMBER. | Pass | FR-ISS-04, BR-06. |
| TC-AGL-14.4-08 | Create issue (API) | Verify that a team member cannot set story points or assign someone else, but can assign themselves | Signed in as Karim | 1. POST a Story with points. 2. POST a Task assigned to Nila. 3. POST a Task assigned to Karim. | Build: master 92c283a (staging). 1. storyPoints 3. 2. assigneeId Nila. 3. assigneeId Karim | 1. 403. 2. 403. 3. 201, assignee Karim. | Run 1: Karim sets points 403 FORBIDDEN_ROLE; Karim assigns Nila 403 FORBIDDEN_ROLE; Karim assigns himself 201. | Pass | §1.3: only PM and admin set points; team members assign only themselves (default, Q4). 403 FORBIDDEN_ROLE (inferred). |
| TC-AGL-14.4-09 | Create issue (API) | Verify that a non-member gets the same 404 as for a project that does not exist | Signed in as Hasan, then Rahim | 1. As Hasan, POST /projects/QAISS/issues. 2. As Rahim, POST /projects/QANOPROJ/issues. | Build: master 92c283a (staging). type TASK | Both 404 with the same code. Nothing saved. | Run 1: Hasan (not a member) 404 NOT_FOUND; unknown project 404 NOT_FOUND; same answer. | Pass | BR-03, FR-PRJ-04. |
| TC-AGL-14.4-10 | Create issue (API) | Verify that no issue can be created in an archived project | QAISA has one issue; signed in as Rahim | 1. PATCH /projects/QAISA with isArchived true. 2. POST /projects/QAISA/issues. | Build: master 92c283a (staging). type TASK | 1. 200. 2. 409 PROJECT_ARCHIVED. | Run 1: issue before archiving 201 QAISA-1; archive 200; create after archiving 409 PROJECT_ARCHIVED. | Pass | BR-15. |
| TC-AGL-14.4-11 | Create issue (API) | Verify that an issue cannot be created without signing in | No token | POST /projects/QAISS/issues with no Authorization header. | Build: master 92c283a (staging). type TASK | 401. Nothing saved. | Run 1: no token 401. | Pass | §5.3 bearer JWT. |
| TC-AGL-14.4-12 | View issue (API) | Verify that a member sees every field of an issue | Case 01 done; signed in as Karim | GET /issues/QAISS-1. | Build: master 92c283a (staging). QAISS-1 | 200 with key, type, title, description, status, priority, storyPoints, assignee, reporter, sprint, bug, version, createdAt, updatedAt; ETag = version. | Run 1: Karim detail 200; fields present; description "As a customer I can save my cart", reporter Rahim Ahmed, assignee Karim Hossain; ETag "1" = version 1. | Pass | FR-ISS-07, §5.3. |
| TC-AGL-14.4-13 | View issue (API) | Verify that a Bug shows its reproduction details | Case 04 done; signed in as Nila | GET /issues/QAISS-4. | Build: master 92c283a (staging). QAISS-4 | 200, type BUG, bug fields as saved (severity MAJOR, steps). | Run 1: Nila bug detail 200; type BUG, severity MAJOR, steps saved. | Pass | FR-ISS-07, FR-BUG-01. |
| TC-AGL-14.4-14 | View issue (API) | Verify that a non-member cannot read an issue and gets the same 404 as for a missing issue | Case 01 done | 1. As Hasan, GET /issues/QAISS-1. 2. As Hasan, GET /issues/QAISS-999. 3. As Admin, GET /issues/QAISS-1. | Build: master 92c283a (staging). QAISS-1, QAISS-999 | 1 and 2. 404 with the same code and no issue data. 3. 200: an admin sees every project. | Run 1: Hasan 404 NOT_FOUND; unknown issue 404 NOT_FOUND; same answer, only Problem Details fields (statusCode, code, message, type, title, status, detail, instance, requestId), no issue data; admin (not a member) 200. | Pass | BR-03, FR-PRJ-04, §1.3. |
| TC-AGL-14.4-15 | Activity (API) | Verify that a member can read an issue's history, oldest first, with who and when | Case 01 done; signed in as Rahim | 1. GET /issues/QAISS-1/activity. 2. GET with page 1, size 1. 3. As Hasan, GET the same. | Build: master 92c283a (staging). QAISS-1 | 1. 200; first row CREATED by Rahim with a time. 2. One row; total = all rows. 3. 404. | Run 1: history 1 row(s): CREATED by Rahim Ahmed; page 1 size 1: 200, 1 item, total 1; Hasan 404. | Pass | FR-ACT-01, §5.3 page and size. |
| TC-AGL-14.4-16 | Activity (API) | Verify that history cannot be changed or deleted through the API | Case 15 done; signed in as Rahim | PATCH and DELETE on /issues/QAISS-1/activity and /issues/QAISS-1/activity/{id}; then GET the history. | Build: master 92c283a (staging). newValue "x" | 405 each time. History unchanged. | Run 1: PATCH /activity: 405; PATCH /activity/648: 405; DELETE /activity: 405; DELETE /activity/648: 405; history unchanged. | Pass | FR-ACT-02, BR-12. |
| TC-AGL-14.4-17 | Edit issue (API) | Verify that a member can edit an issue with If-Match; the version goes up and the change is in the history | Case 02 done; signed in as Rahim | 1. GET /issues/QAISS-2 (version v). 2. PATCH with If-Match "v". 3. GET the history. | priority HIGH | 2. 200, priority HIGH, version v+1, ETag "v+1". 3. Last row: priority MEDIUM → HIGH by Rahim. | Run 2: edit 200 version 1 → 2, ETag "2"; priority HIGH; history: priority MEDIUM → HIGH by Rahim Ahmed. | Pass | FR-ISS-02, FR-ACT-01, §2.2. |
| TC-AGL-14.4-18 | Edit issue (API) | Verify that an edit without If-Match is refused | Signed in as Rahim | PATCH /issues/QAISS-2 with no If-Match. | priority LOW | 428 PRECONDITION_REQUIRED. Nothing changed. | Run 2: no If-Match 428 PRECONDITION_REQUIRED; unchanged. | Pass | FR-ISS-02. |
| TC-AGL-14.4-19 | Edit issue (API) | Verify that two edits on the same version do not overwrite each other | Case 03 done (QAISS-3 at version v) | 1. Rahim PATCH with If-Match "v". 2. Karim PATCH with If-Match "v". 3. Karim PATCH again with If-Match "v+1". 4. GET /issues/QAISS-3. | 1. priority HIGH. 2 and 3. description "Karim edit" | 1. 200, version v+1. 2. 409 VERSION_CONFLICT with the current issue (version v+1). 3. 200. 4. Both changes kept. | Run 2: Rahim on v1: 200; Karim on v1: 409 VERSION_CONFLICT, current version 2; Karim again on v2: 200; both kept: priority HIGH, description "Karim edit". | Pass | FR-ISS-02 scenario, BR-04. The SRS has Karim change status; status is changed through /transitions (AGL-19), so description is used here. |
| TC-AGL-14.4-20 | Edit issue (API) | Verify that reassigning keeps one assignee and records "old → new" with who | QAISS-1 assigned to Karim; signed in as Rahim | 1. PATCH /issues/QAISS-1. 2. GET the history. | assigneeId Nila | 1. 200, assignee Nila only. 2. Last row: assignee Karim → Nila by Rahim, with the time. | Run 2: reassign 200, assignee Nila Akter; history: Karim Hossain → Nila Akter by Rahim Ahmed at 2026-12-21T07:53:39.574Z. | Pass | FR-ISS-04 scenario. |
| TC-AGL-14.4-21 | Edit issue (API) | Verify that an issue cannot be reassigned to a non-member | Signed in as Rahim | PATCH /issues/QAISS-1. | assigneeId Hasan | 422 ASSIGNEE_NOT_MEMBER. Nothing changed. | Run 2: assign Hasan 422 ASSIGNEE_NOT_MEMBER; unchanged. | Pass | FR-ISS-04, BR-06. |
| TC-AGL-14.4-22 | Edit issue (API) | Verify the story point scenario of the SRS on edit | QAISS-1 is a Story; signed in as Rahim | PATCH /issues/QAISS-1 once per value, each with the current version. | storyPoints 5, 4, 0, 21 | 5: 200. 4: 422. 0: 422. 21: 200. | Run 2: points 5: 200 ; points 4: 422 INVALID_POINTS; points 0: 422 INVALID_POINTS; points 21: 200 . | Pass | FR-ISS-05 scenario. |
| TC-AGL-14.4-23 | Edit issue (API) | Verify that a team member cannot set points or assign someone else on edit | Signed in as Karim | PATCH /issues/QAISS-2 twice. | 1. storyPoints 3. 2. assigneeId Nila | 403 both times. Nothing changed. | Run 2: Karim sets points 403; Karim assigns Nila 403; unchanged. | Pass | §1.3, Q4 default. |
| TC-AGL-14.4-24 | Edit issue (API) | Verify that an issue in an archived project cannot be edited | Case 10 done; signed in as Rahim | PATCH /issues/QAISA-1. | priority HIGH | 409 PROJECT_ARCHIVED. | Run 2: edit in archived QAISASDH 409 PROJECT_ARCHIVED. | Pass | BR-15. Same check as TC-AGL-11.4-31. |
| TC-AGL-14.4-25 | Edit issue (API) | Verify that a non-member cannot edit an issue | Signed in as Hasan | PATCH /issues/QAISS-1 with the current version. | priority LOW | 404. Nothing changed. | Run 2: Hasan edit 404 NOT_FOUND; unchanged. | Pass | BR-03. |

## Run history

| Run | Date | Build | Pass | Fail | Not run | Bugs | By |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Dec 18, 2026 | Staging, deployed from master 92c283a (AGL-14.1 and AGL-14.2 merged), Node script (run-14.4-staging.mjs); 14 re-checked with recheck-14-and-11.4-21.mjs | 16 (01 to 16) | 0 | 9 (17 to 25: wait for AGL-14.3, PR #106) | None | QA 2 · Sanzida Khan Mitu |
| 2 | Dec 21, 2026 | Staging, deployed from master 9777a24 (AGL-14.3, PR #106, merged), same Node script (run-14.4-staging.mjs); projects QAISSSDH and QAISASDH | 25 (01 to 25) | 0 | 0 | None | QA 2 · Sanzida Khan Mitu |
| 3 | Dec 21, 2026 | Staging, deployed from master 9777a24 (AGL-14.3, PR #106, merged), same script, run again for TC-AGL-13.2-10; projects QAISSJXK and QAISAJXK | 25 (01 to 25) | 0 | 0 | None | QA 2 · Sanzida Khan Mitu |

**Current total (latest result per case): 25 pass, 0 fail, 0 not run, 25 cases.**

Note on run 1: the first script marked 14 as Fail because it read the Problem Details fields "title" and "status" as issue data. The answer held only Problem Details fields (statusCode, code, message, type, title, status, detail, instance, requestId), so 14 is a Pass. The script was fixed; no bug.

## Coverage

| Requirement | Cases |
| --- | --- |
| FR-ISS-01 create an issue | 01–03 |
| FR-ISS-02 edit an issue safely | 17–19 |
| FR-ISS-04 single assignee and reassignment history | 07, 20, 21 |
| FR-ISS-05 story points | 06, 22 |
| FR-ISS-07 issue detail | 12–14 |
| FR-BUG-01 report a bug | 04, 05, 13 |
| FR-ACT-01 history of key changes | 01, 15, 17, 20 |
| FR-ACT-02 history cannot be changed | 16 |
| BR-03 non-members get 404 | 09, 14, 15, 25 |
| BR-15 archived project is read-only | 10, 24 |
| §1.3 who may set points and assign | 08, 23 |

Cases from other documents that waited for AGL-14 and run with this task: TC-AGL-11.4-21, 31, 39 (docs/project-test-cases.md) and TC-AGL-13.2-09, 10 (docs/issue-keys-activity-log-test-cases.md). Their results are recorded in those documents.

Not covered here: status changes (POST /issues/{key}/transitions, AGL-19), bug links (AGL-24), comments (AGL-22, 23) and the issue screens (AGL-15).
