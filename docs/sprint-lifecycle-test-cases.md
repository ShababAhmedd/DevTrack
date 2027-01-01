# AGL-17.2: Sprint lifecycle test cases and run

Test cases for the sprint lifecycle API (plan, start, complete) in DevTrack, written for task AGL-17.2 (seat: QA, Any). Reviewer: Dev 2 (Mashrur). **Run 1 (Dec 31, 2026, staging): 16 passed, 3 failed (15, 16, 18).**

Scope: AGL-17.1: create, list and view sprints; add and remove backlog issues with the planned points total; start; complete. This is API only: no sprint screens were found in the frontend.

Requirements covered: FR-SPR-01 to 05, BR-01, BR-03, BR-09, BR-10, BR-11, BR-15, FR-PRJ-02 (archived read-only), SRS §1.3, §4.2, §5.3, NFR-SEC-04. FR-SPR-06 and FR-ACT-01 are touched by TC-AGL-17.2-14.

Build the cases were written against: `6bfab6d` (the AGL-17.1 code, PR #111).

## Before you run

**Staging**

- API base: `https://devtrack4-api-staging.vercel.app/api/v1`. Web: `https://devtrack4-staging.vercel.app`, which forwards `/api/*` to the same API (`frontend/vercel.json`).
- Staging deploys from `master`. Record the deployed commit in each Test Data cell and in the run history.
- Deployment check: `GET /projects/ECOM/sprints` with no token should give 401. A 404 suggests the sprint routes are not deployed (inferred).
- The first request after an idle period can be slow.

**Accounts** (seed accounts; passwords supplied separately, never write them in this file)

| User | Role | In the test projects |
| --- | --- | --- |
| rahim@devtrack.local | Project Manager | Manager of all three |
| sadia@devtrack.local | Project Manager | Member of project A, not its manager |
| karim@devtrack.local | Team Member | Member of project A |
| mim@devtrack.local | Team Member | Not a member |
| admin@devtrack.local | Admin | Not a member |

Sign in with `POST /auth/login` (`email`, `password`) and send `Authorization: Bearer <accessToken>`. The response also gives `user.id`. Login is limited to 10 per minute per IP, so sign each user in once at the start. The access token lasts 15 minutes: on a 401 for a signed-in user, sign that user in again, within the login limit.

**Shared data rules**

- Staging data is shared and persistent. Projects cannot be deleted, and the build has no route to delete a sprint. Everything a run creates stays.
- All cases use new projects only. No seed sprint or issue is changed.
- Run in number order. Later cases depend on the state left by earlier ones. If a case fails and leaves the wrong state, make a new project and repeat its setup.

**Setup** (as Rahim)

1. Pick three random letters `<xyz>`. Create three projects with `POST /projects`: A = `QASPA<xyz>`, B = `QASPB<xyz>`, C = `QASPC<xyz>`. Body: `key`, `name` ("QA AGL-17.2 A" and so on), `startDate` "2027-01-01", `endDate` "2027-03-31", `description`, `objectives`.
2. Add Karim and Sadia to A with `POST /projects/{A}/members`, body `{"userIds": ["<karimId>", "<sadiaId>"]}`.
3. In A, create seven Tasks with `POST /projects/{A}/issues` (`type` "TASK", `title`, `storyPoints`), in this order: A-1 (5), A-2 (3), A-3 (8), A-4 (no points), A-5 (2), A-6 (3), A-7 (1).
4. In B, create B-1 and B-2 (1 point each). In C, create C-1, C-2 and C-3 (1 point each).

`A-n`, `B-n` and `C-n` mean the keys in these new projects. S1, S2 and so on mean the sprint ids returned on create.

**Clean up** (after case 19): close S2 in A as Rahim, then archive A and B with `PATCH /projects/{key}`, body `{"isArchived": true}`. Project C is archived by case 19 and keeps an ACTIVE sprint.

## Test cases

Where the expected results come from: only the SRS and the ticket text, including the AGL-17 acceptance criteria confirmed on Dec 28. The build is only used to decide how to run a step.

- **(inferred)**: the SRS does not say exactly what is returned; taken from a related section.
- **(design choice)**: not in the SRS; decided in the build. Recorded, not raised as a bug.
- **TBD**: no requirement decides it, or the sources conflict. Record what is seen.

| Test Case ID | Module | Test Case Title | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Test Result (Pass/Fail) | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TC-AGL-17.2-01 | Create sprint (API) | Verify that a project manager can create a planned sprint with a name and goal | Setup done; signed in as Rahim | 1. POST /projects/{A}/sprints.<br>2. GET /sprints/{S1}.<br>3. GET /projects/{A}/sprints.<br>4. POST /projects/{A}/sprints for a second sprint (S0) with a start date. | S1: name "QA S1", goal "Checkout basics", no dates. S0: name "QA S0", startDate "2026-11-08" | 1. 201 (inferred), status PLANNED, name and goal saved, no committed or completed points.<br>2. Same data, no issues.<br>3. S1 is listed.<br>4. TBD: record the returned dates. FR-SPR-01 expects end date 2026-11-21, but AGL-17 gives dates only at start. | 201, PLANNED, listed. Step 4: 201, but startDate and endDate returned null; the date sent was dropped. | Pass | FR-SPR-01, AGL-17. No dates for sprint S1, as in the ticket. |
| TC-AGL-17.2-02 | Create sprint (API) | Verify that a sprint with a missing or over-long name or goal is refused | Signed in as Rahim; note the sprint count of A | 1. POST with no name.<br>2. POST with a blank name.<br>3. POST with an 81-character name.<br>4. POST with a 256-character goal.<br>5. GET /projects/{A}/sprints. | Names and goal built from the letter T | 1 to 4. 400 VALIDATION_FAILED naming the field (inferred).<br>5. The count is unchanged. | All four gave 400 VALIDATION_FAILED naming the field. Count unchanged. | Pass | FR-SPR-01. Limits 80 and 255 from §5.2. 400 from §5.3; 422 would follow the FR-ISS-01 pattern, so record the status. |
| TC-AGL-17.2-03 | Plan sprint (API) | Verify that added backlog issues leave the backlog and their points are summed | 01 done; signed in as Rahim | 1. POST /sprints/{S1}/issues.<br>2. GET /sprints/{S1}.<br>3. GET /projects/{A}/backlog?size=100. | {"issueKeys": ["A-1","A-2","A-3"]} | 1. 200 (inferred).<br>2. 3 issues, planned points 16.<br>3. A-1 to A-3 are not in the backlog; A-4 to A-7 are. | 200. 3 issues, planned 16; they left the backlog. | Pass | FR-SPR-02 scenario "Planned points total", BR-11. |
| TC-AGL-17.2-04 | Plan sprint (API) | Verify that an issue without points is added and counted as not estimated | 03 done; signed in as Rahim | 1. POST /sprints/{S1}/issues.<br>2. GET /sprints/{S1}. | {"issueKeys": ["A-4","A-5"]} | Both added. The sprint shows 1 issue not estimated (unestimatedCount 1) and planned points 18. | 200. unestimatedCount 1, planned 18. | Pass | FR-SPR-02 scenario "Unestimated issue warning". |
| TC-AGL-17.2-05 | Plan sprint (API) | Verify that an issue removed from a planned sprint returns to the backlog and the total drops | 04 done; signed in as Rahim | 1. DELETE /sprints/{S1}/issues/A-5.<br>2. GET /sprints/{S1}.<br>3. GET the backlog of A. | A-5 (2 points) | 1. 200 (inferred).<br>2. A-1 to A-4 remain, planned points 16, 1 not estimated.<br>3. A-5 is in the backlog. | 200. Planned 16, 1 not estimated; A-5 back in the backlog. | Pass | FR-SPR-02, AGL-17 "adds or removes backlog issues". |
| TC-AGL-17.2-06 | Plan sprint (API) | Verify that an issue already in an open sprint, an unknown issue and another project's issue cannot be added | 05 done. As Rahim, create S2 ("QA S2") and add A-6 | 1. POST /sprints/{S2}/issues with A-1 and A-5.<br>2. POST with A-999.<br>3. POST with HRMS-1.<br>4. GET S1, S2 and the backlog. | Rahim is not a member of HRMS | 1. Refused (4xx, code TBD). A-1 stays in S1 only.<br>2 and 3. 404 (inferred).<br>4. S1 unchanged; S2 holds A-6 only. | Step 1: 422 VALIDATION_FAILED, nothing added. Steps 2 and 3: 404. S1 and S2 unchanged. | Pass | BR-11, NFR-SEC-04. That A-5 is also left out in step 1 is all-or-nothing (design choice). If A-5 was added, remove it before case 07. |
| TC-AGL-17.2-07 | Roles (API) | Verify that a team member and a project manager who does not manage the project get 403 on every sprint change | S1 and S2 PLANNED; no ACTIVE sprint in A | As Karim, then as Sadia:<br>1. POST /projects/{A}/sprints.<br>2. POST /sprints/{S1}/issues (A-5).<br>3. DELETE /sprints/{S1}/issues/A-1.<br>4. POST /sprints/{S1}/start.<br>5. POST /sprints/{S1}/close.<br>6. GET the list and S1.<br>Then as Rahim GET S1. | Valid bodies, so only the role can refuse them. Start: 2027-01-03 to 2027-01-16 | 1 to 5. 403 FORBIDDEN_ROLE.<br>6. 200 (inferred: members read).<br>S1 is unchanged and PLANNED; no sprint was added. | 403 FORBIDDEN_ROLE on all five for both users; reads 200. S1 unchanged. | Pass | AGL-17 "Other members get 403"; §1.3 gives a PM rights on own projects only. |
| TC-AGL-17.2-08 | Access (API) | Verify that a non-member gets 404 on every sprint route and that no token gets 401 | S1 PLANNED; signed in as Mim | 1. GET and POST /projects/{A}/sprints.<br>2. GET /sprints/{S1}.<br>3. POST issues, DELETE issue, start, close on S1.<br>4. GET /sprints/999999999.<br>5. GET /sprints/{S1} with no token.<br>6. As Rahim, GET S1. | Valid bodies | 1 to 3. 404 NOT_FOUND with no project or sprint data.<br>4. The same 404.<br>5. 401 UNAUTHENTICATED.<br>6. S1 unchanged. | 404 NOT_FOUND on every route and the unknown id; 401 without a token. S1 unchanged. | Pass | BR-03, FR-PRJ-04, NFR-SEC-04, §5.3. |
| TC-AGL-17.2-09 | Start sprint (API) | Verify that a sprint with no issues cannot be started | No ACTIVE sprint in A. As Rahim, create S3 with no issues | 1. POST /sprints/{S3}/start.<br>2. GET /sprints/{S3}. | 2027-01-03 to 2027-01-16 | 1. 422 SPRINT_EMPTY.<br>2. PLANNED, no committed points. | 422 SPRINT_EMPTY; still PLANNED. | Pass | FR-SPR-03 scenario "Empty sprint", §4.2. Run before case 11, so the one-active rule cannot answer first. |
| TC-AGL-17.2-10 | Start sprint (API) | Verify that a sprint cannot be started without valid dates | S1 PLANNED with 4 issues; no ACTIVE sprint; signed in as Rahim | POST /sprints/{S1}/start once per body, then GET S1. | 1. {}<br>2. startDate only<br>3. end before start<br>4. end equal to start<br>5. "2027-02-30" as startDate | Each refused with 400 VALIDATION_FAILED (inferred). S1 stays PLANNED with no dates. | All five gave 400 VALIDATION_FAILED; S1 stayed PLANNED with no dates. | Pass | AGL-17 "Start needs a start date, an end date after it". |
| TC-AGL-17.2-11 | Start sprint (API) | Verify that starting a sprint makes it active and freezes the committed points | 10 done; signed in as Rahim | 1. POST /sprints/{S1}/start.<br>2. GET /sprints/{S1}. | startDate 2027-01-03, endDate 2027-01-16 | 1. 200 (inferred).<br>2. ACTIVE, the two dates saved, committed points 16, 4 issues. | 200. ACTIVE with both dates, committed 16, 4 issues. | Pass | FR-SPR-03 scenario "Start", BR-09. The board part of the scenario is not covered. |
| TC-AGL-17.2-12 | Start sprint (API) | Verify that a second sprint cannot be started and that wrong-state actions are refused | 11 done; S2 PLANNED with A-6; signed in as Rahim | 1. POST /sprints/{S2}/start.<br>2. POST /sprints/{S1}/start again.<br>3. POST /sprints/{S2}/close.<br>4. GET S1 and S2. | Step 1 and 2 dates 2027-01-03 to 2027-01-16 | 1. 409 ACTIVE_SPRINT_EXISTS.<br>2. Refused (code TBD).<br>3. Refused (code TBD).<br>4. S1 ACTIVE and unchanged; S2 PLANNED. | Step 1: 409 ACTIVE_SPRINT_EXISTS. Step 2: 409 ACTIVE_SPRINT_EXISTS. Step 3: 422 INVALID_TRANSITION. States unchanged. | Pass | BR-01, FR-SPR-03, §4.2 (start only from PLANNED, close only from ACTIVE). |
| TC-AGL-17.2-13 | Roles (API) | Verify that only an allowed user can change or complete an active sprint | S1 ACTIVE | 1. As Karim and as Sadia: close S1, add A-5, DELETE A-2.<br>2. As Mim: the same three.<br>3. As Rahim, GET S1. | Valid bodies | 1. 403 FORBIDDEN_ROLE.<br>2. 404 NOT_FOUND.<br>3. ACTIVE, 4 issues, committed 16. | Karim and Sadia 403, Mim 404. S1 unchanged. | Pass | AGL-17, §1.3, BR-03. |
| TC-AGL-17.2-14 | Scope change (API) | Verify that the committed points stay frozen when the scope or an estimate changes after start | S1 ACTIVE, committed 16; signed in as Rahim | 1. Add A-7 to S1, then GET S1.<br>2. DELETE A-7, then add it again.<br>3. DELETE A-2, then GET S1 and the backlog.<br>4. Add A-2 again, then GET S1.<br>5. GET /issues/A-4, then PATCH it with If-Match and the version read.<br>6. GET S1.<br>7. GET /issues/A-7/activity. | PATCH {"storyPoints": 2} | 1. A-7 added and marked added after start; planned 17, committed 16.<br>2. Removed, then back; committed 16.<br>3. A-2 is in the backlog; planned 14, committed 16.<br>4. Planned 17, committed 16; A-2 is not marked added after start (inferred).<br>5. 200.<br>6. Planned 19 (inferred), committed 16.<br>7. Sprint changes recorded with who and when. | Committed stayed 16 throughout; planned 17, 14, 17, 19. A-7 marked added after start, A-2 not. Sprint changes in the activity of A-7. | Pass | BR-09, FR-SPR-06 (not in the ticket's Covers list), FR-ACT-01. |
| TC-AGL-17.2-15 | Complete sprint (API) | Verify that completing a sprint returns unfinished issues to the top of the backlog | 14 done; signed in as Rahim | 1. Record GET of the backlog of A.<br>2. POST /sprints/{S1}/close.<br>3. GET /sprints/{S1}.<br>4. GET the backlog. | S1 holds A-1, A-2, A-3, A-4, A-7, all To Do. A-5 is in the backlog | 2. 200 (inferred).<br>3. CLOSED, committed 16, completed 0. plannedPoints is the planned total just before close, 19 (AGL-17 keeps planned and completed points).<br>4. All five are above A-5, with status To Do; their order among themselves is kept (inferred). | 200. CLOSED, committed 16, completed 0; five issues above A-5, To Do. plannedPoints 16 (was 19 before close). | Fail | FR-SPR-04, BR-10, AGL-17 "go back to the top of the backlog". Done issues are not covered (see Left out). BUG-AGL-17-01. |
| TC-AGL-17.2-16 | Closed sprint (API) | Verify that a completed sprint is read-only and keeps its figures | 15 done; signed in as Rahim | 1. Add A-5 to S1.<br>2. DELETE /sprints/{S1}/issues/A-1.<br>3. Start S1.<br>4. Close S1.<br>5. GET S1 and the list of A. | Start dates 2027-01-03 to 2027-01-16 | 1 to 4. 409 SPRINT_CLOSED.<br>5. S1 is CLOSED with its dates, goal, committed 16 and completed 0; A-5 still in the backlog. plannedPoints 19, as before close (AGL-17). | All four 409 SPRINT_CLOSED; figures kept. plannedPoints 16. | Fail | BR-15, §5.3, FR-SPR-05. Remove may answer 404 because A-1 has left S1; record it. Only the plannedPoints check failed. BUG-AGL-17-01. |
| TC-AGL-17.2-17 | Next sprint (API) | Verify that a returned issue can be planned again and the next sprint can start | S1 CLOSED; S2 PLANNED with A-6; signed in as Rahim | 1. Add A-1 to S2.<br>2. Start S2 with a 7-day range.<br>3. If refused, start S2 with 2027-01-03 to 2027-01-16.<br>4. GET S2 and S1. | A-1 (5), A-6 (3). Step 2: 2027-01-03 to 2027-01-09 | 1. 200 (inferred).<br>2. TBD (the SRS and AGL-17 differ on sprint length): record accept or refuse.<br>4. S2 ACTIVE, committed 8; S1 figures unchanged. | 200. The 7-day start was accepted. S2 ACTIVE, committed 8; S1 unchanged. | Pass | BR-11, BR-01. The SRS requires 14 days; AGL-17 only an end after the start. |
| TC-AGL-17.2-18 | Start race (API) | Verify that two simultaneous starts give exactly one active sprint, and that an admin cannot start or complete a sprint | Project B. As Rahim, create R1 (B-1) and R2 (B-2). Signed in as Rahim and Admin | 1. Prepare POST /sprints/{R1}/start and POST /sprints/{R2}/start, both with Rahim's token, in two API client tabs, then send both as close together as possible.<br>2. GET the list of B.<br>3. As Admin, POST /sprints/{loser}/start and POST /sprints/{winner}/close.<br>4. As Rahim, close the winner.<br>5. Create a new sprint with the returned issue and race it against the loser. Do 3 rounds in total; close the last winner. | 2027-01-03 to 2027-01-16 | Each round: step 1 gives one 200 (inferred) and one 409 ACTIVE_SPRINT_EXISTS, with exactly one ACTIVE sprint and the loser still PLANNED. Step 3: both get 403 FORBIDDEN_ROLE (AGL-17: only the project manager). Step 4: 200 (inferred). | 3 rounds: one 200 and one 409 ACTIVE_SPRINT_EXISTS each. Winner: Rahim, Rahim, Admin. Admin close 200. Requests sent together by script. | Fail | BR-01, FR-SPR-03 scenario "at once", AGL-17. The one-active rule held; the Admin check failed. BUG-AGL-17-02. SRS §1.3 allows Admin; the confirmed AGL-17 criteria take precedence (BA). Sending by hand cannot prove the two requests overlapped; real concurrency is covered by the k6 scenarios TC-AGL-10.4-01 to 03. Steps changed after run 1: run 1 sent one racing start and the close as Admin. |
| TC-AGL-17.2-19 | Archived project (API) | Verify that sprints of an archived project can be read but not changed | Project C, signed in as Rahim. Create P1 (C-1) and start it; create P2 (C-2) | 1. PATCH /projects/{C} with isArchived true.<br>2. Create a sprint.<br>3. Add C-3 to P2, DELETE C-2 from P2.<br>4. Start P2, close P1.<br>5. GET the list, P1 and P2. | 2027-01-03 to 2027-01-16 | 1. 200.<br>2 to 4. 409 PROJECT_ARCHIVED (for starting P2, inferred: P1 is ACTIVE, so ACTIVE_SPRINT_EXISTS could also answer).<br>5. 200; P1 ACTIVE, P2 PLANNED, both unchanged. | Archive 200; all five changes 409 PROJECT_ARCHIVED; reads 200; P1 ACTIVE, P2 PLANNED. | Pass | BR-15, FR-PRJ-02. P1 stays ACTIVE for good, because an archived project cannot be changed. |

## Run history

| Run | Date | Build | Pass | Fail | Not run | Bugs | By |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Dec 31, 2026 | Staging; deployed commit `6bfab6d` | 16 | 3 | 0 | BUG-AGL-17-01, BUG-AGL-17-02 | QA |

**Current total: 16 pass, 3 fail, 0 not run, 19 cases.**

Run 1 notes:

- Revised on Jan 1, 2027 after BA validation: cases 15, 16 and 18 were first recorded as Pass. Their expected results now follow the confirmed AGL-17 criteria, and the recorded actual results are unchanged. The steps of case 18 were also changed after run 1 and have not been re-run: both racing starts are now sent by Rahim, and Admin only tries to start and close.
- The requests were sent by a script, including the simultaneous starts in case 18. One screenshot per case, rendered from the recorded requests and responses, is kept with the ticket notes (outside the repository).
- Test data: projects QASPAJFS, QASPBJFS (both archived afterwards) and QASPCJFS (archived by case 19, keeps an ACTIVE sprint).
- Starting the sprint that is already active answers 409 ACTIVE_SPRINT_EXISTS (case 12, code TBD).

## Coverage

| Requirement | Cases |
| --- | --- |
| FR-PRJ-02 archived project is read-only (partial) | 19 |
| FR-SPR-01 create a sprint | 01, 02 |
| FR-SPR-02 plan sprint content | 03 to 06 |
| FR-SPR-03 start, one active per project | 09 to 12, 17, 18 |
| FR-SPR-04 close a sprint (partial: no Done issues) | 15 |
| FR-SPR-05 sprint history (partial: no Done issues) | 16 |
| FR-SPR-06 scope change (partial) | 14 |
| BR-01 one active sprint | 12, 18 |
| BR-03, NFR-SEC-04 non-members get 404 | 06, 08, 13 |
| BR-09 committed points frozen | 11, 14 |
| BR-10 unfinished issues return (partial: no Done issues) | 15 |
| BR-11 one open sprint per issue | 03, 06, 17 |
| BR-15 closed and archived are read-only | 16, 19 |
| §1.3 who may manage sprints | 07, 13, 18 |
| FR-ACT-01 sprint changes recorded (partial) | 14 |

Related earlier cases in `docs/data-integrity-test-cases.md`: TC-AGL-02.5-01, 13, 14, 25, 26, 27, 37 and 38 overlap with these. TC-AGL-02.5-28 and 36 were updated to the confirmed AGL-17 criteria: no fixed 14-day length, and dates are set at start.

**Left out** (limit of 20 cases, or cannot be run):

- Completing a sprint that has Done issues (Done issues stay, completed points): needs a seed sprint, which cannot be restored, and the build has no status transition route to make Done issues in a test project. Run it once that route exists.
- Deleting a PLANNED sprint (SRS §4.2, TC-AGL-02.5-39 to 41): not in AGL-17 and there is no route for it.
- Burndown, sprint report and board (FR-RPT-01, 02, FR-BRD-01): later work.
- Removing a Done issue from an active sprint: needs a Done issue in a disposable sprint.
- Editing a Done issue after its sprint closes: would change seed data further.
- Database constraints (TC-AGL-02.5-02, 16): not an API run.
- 50 simultaneous starts (NFR-PERF-05): covered by the k6 scenarios, TC-AGL-10.4-01 to 03.
- Paging of the sprint list (§5.3 `page`, `size`).
- Write and read rate limits (NFR-SEC-07): only a login limiter was found.
- "Automated tests for each rule, CI green" (AGL-17): a CI check, not a staging case. The tests are in `backend/test/sprints.e2e-spec.ts`.
