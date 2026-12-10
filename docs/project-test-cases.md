# AGL-11.4: Project creation and membership test cases and run

Test cases for projects and project membership in DevTrack (API and screen), written by QA 2 (Sanzida Khan Mitu) for task AGL-11.4. Reviewed by QA 1.

Scope: the tasks AGL-11.1 (create and view projects, API), AGL-11.2 (edit, immutable key, archive) and AGL-11.3 (manage members).

Requirements covered: FR-PRJ-01, FR-PRJ-02, FR-PRJ-03, FR-PRJ-04, BR-03, BR-14, BR-15, §1.3, §5.3.

Seed data (credentials supplied separately):

| Project | Manager | Members |
| --- | --- | --- |
| ECOM (E-Commerce Platform) | rahim@devtrack.local (Project Manager) | Rahim, Karim, Hasan, Nila, Tomal, Farhan |
| HRMS (HR Management System) | sadia@devtrack.local (Project Manager) | Sadia, Karim, Farhan, Mim, Imran, Tania |

admin@devtrack.local (Admin) is a member of no project. Hasan is not a member of HRMS, the same example the SRS uses in FR-PRJ-04.

Projects cannot be deleted. The cases create test projects with keys that start with QA, so they are easy to tell apart from the seed projects. The seed projects ECOM and HRMS are only read, never changed, except where a case says otherwise.

API paths in this file are relative to /api/v1 (SRS §5.3). Errors are Problem Details (RFC 9457) with a `code` and a `requestId`.

Expected results follow the SRS. Where the code on master or on the AGL-11.2 branch answers differently, the case says so in Remarks.

| Test Case ID | Module | Test Case Title | Preconditions | Test Steps | Test Data | Expected Result | Actual Result | Test Result (Pass/Fail) | Remarks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TC-AGL-11.4-01 | Create project (API) | Project manager creates a project | Signed in as Rahim | 1. POST /projects with the test data. 2. GET /projects/QAPRJA. 3. GET /projects as Rahim. | key QAPRJA, name "QA Project A", startDate 2026-12-10, endDate 2027-01-22, description "QA test project", objectives "Test FR-PRJ-01" | 1. 201 with key QAPRJA, every field saved, managerId = Rahim's id, isArchived false. 2. 200 with the same data. 3. QAPRJA is in Rahim's list (he is a member). |  | Not run | FR-PRJ-01. "Next issue key is QAPRJA-1" can be checked only once issues exist (FR-ISS-01). |
| TC-AGL-11.4-02 | Create project (API) | Admin creates a project | Signed in as Admin | 1. POST /projects. 2. GET /projects/QAADM. | key QAADM, name "QA Admin Project", dates 2026-12-10 to 2027-01-22 | 1. 201, managerId = Admin's id. 2. 200. |  | Not run | §1.3: Admin can create projects. |
| TC-AGL-11.4-03 | Create project (API) | Team member cannot create a project | Signed in as Karim | 1. POST /projects. 2. As Admin, GET /projects/QAKARIM. | key QAKARIM, name "Not allowed", dates 2026-12-10 to 2027-01-22 | 1. 403 FORBIDDEN_ROLE. 2. 404: nothing was saved. |  | Not run | §1.3. |
| TC-AGL-11.4-04 | Create project (API) | Create without signing in | No token | POST /projects with no Authorization header. | key QANOAUTH | 401 UNAUTHENTICATED. Nothing saved. |  | Not run |  |
| TC-AGL-11.4-05 | Create project (API) | Lowercase key is saved in uppercase | Signed in as Rahim | 1. POST /projects. 2. GET /projects/QALOW. | key "qalow", name "QA Lowercase" | 1. 201 with key "QALOW". 2. 200. |  | Not run | BR-14 "unique ignoring case". |
| TC-AGL-11.4-06 | Create project (API) | Duplicate key, any case | ECOM exists | POST /projects three times, once per key. | keys "ecom", "ECOM", "Ecom" | 409 PROJECT_KEY_TAKEN each time. No new project. |  | Not run | FR-PRJ-01 scenario "Duplicate key", BR-14. |
| TC-AGL-11.4-07 | Create project (API) | Key format (SRS examples) | Signed in as Rahim | POST /projects once per key. | keys "E", "ECOM-1", "ECOMMERCE123" | 422 naming "key" each time (code VALIDATION_FAILED, field "key"). Nothing saved. |  | Not run | FR-PRJ-01 scenario outline "Key format". |
| TC-AGL-11.4-08 | Create project (API) | Key format (more invalid keys) | Signed in as Rahim | POST /projects once per key. | key missing, "", "Q A", "QA1", "ÄBC", "straße", 12 (a number), null | 422 naming "key" each time. Nothing saved. |  | Not run | BR-14: only the letters A–Z. "straße" must not be saved as "STRASSE". |
| TC-AGL-11.4-09 | Create project (API) | Key length boundaries | Signed in as Rahim | POST /projects once per key. | "QB" (2 letters), "QATESTKEYZ" (10 letters) | 201 for both. |  | Not run | BR-14: 2 to 10 letters. The 1- and 11-letter cases are in 07. |
| TC-AGL-11.4-10 | Create project (API) | Name is required, at most 120 characters | Signed in as Rahim | POST /projects once per name. | name missing, "", "   ", 121 characters (key QANAMEA); 120 characters (key QANAMEB) | 400 VALIDATION_FAILED naming "name" for the first four. 201 for 120 characters. |  | Not run | §5.2: name VARCHAR(120) NOT NULL. Spaces are trimmed first. |
| TC-AGL-11.4-11 | Create project (API) | Start and end dates | Signed in as Rahim | POST /projects once per row of test data. | a) start 2027-01-22, end 2026-12-10. b) start 2026-02-30. c) startDate missing. d) endDate missing. e) start = end = 2026-12-10 (key QADATE). | a) to d) 400 VALIDATION_FAILED naming the date. e) 201. |  | Not run | §5.2: end_date >= start_date. |
| TC-AGL-11.4-12 | Create project (API) | Description and objectives are optional | Signed in as Rahim | POST /projects without description and objectives. | key QAOPT, name "QA Optional", dates 2026-12-10 to 2027-01-22 | 201 with description "" and objectives "". |  | Not run | §5.2: both default to ''. |
| TC-AGL-11.4-13 | Create project (API) | Two creates with the same key at the same moment | Signed in as Rahim and as Sadia | Send both POST /projects at the same time (script). | key QARACE for both | One gets 201, the other 409 PROJECT_KEY_TAKEN. Only one QARACE exists. |  | Not run | BR-14, unique index on upper(key). |
| TC-AGL-11.4-14 | Create project (API) | Extra fields cannot set the manager or archive | Signed in as Rahim | POST /projects with extra fields. | key QAXTRA, plus managerId = Sadia's id, isArchived true, id 999 | 201. managerId = Rahim's id, isArchived false, id is not 999. |  | Not run | Unknown fields are removed by the validation whitelist. |
| TC-AGL-11.4-15 | View projects (API) | Admin sees every project | Cases 01 to 14 done | GET /projects as Admin. | none | 200. ECOM, HRMS and every QA project are listed, although Admin is a member of none. total matches the number of projects. |  | Not run | FR-PRJ-04, §1.3: "An administrator sees all projects". |
| TC-AGL-11.4-16 | View projects (API) | Project manager sees only member projects | Cases 01 to 14 done | GET /projects as Rahim, then as Sadia. | none | Rahim: ECOM and the projects he created; not HRMS or QAADM. Sadia: HRMS (and QARACE if her request won in case 13); not ECOM or Rahim's projects. |  | Not run | FR-PRJ-04, BR-03. |
| TC-AGL-11.4-17 | View projects (API) | One person in several projects | Seed data | GET /projects as Karim, then as Hasan. | none | Karim: ECOM and HRMS. Hasan: ECOM only. |  | Not run | FR-PRJ-03 scenario "One person, several projects" (seed data). |
| TC-AGL-11.4-18 | View projects (API) | Non-member gets 404, the same as an unknown project | Seed data | 1. GET /projects/HRMS as Hasan. 2. GET /projects/NOSUCH as Hasan. 3. Compare the two bodies. | HRMS, NOSUCH | 1. and 2. 404 NOT_FOUND, no HRMS data. 3. The bodies are the same apart from requestId and instance. |  | Not run | FR-PRJ-04, BR-03: a 404 must not tell that HRMS exists. |
| TC-AGL-11.4-19 | View projects (API) | Key in the URL is matched without case | Seed data | GET /projects/ecom as Rahim. | ecom | 200 with key "ECOM". |  | Not run | BR-14. |
| TC-AGL-11.4-20 | View projects (API) | Page and size | Signed in as Admin | GET /projects with each query. | a) no query. b) size=1&page=2. c) size=100. d) size=0. e) size=101. f) page=0. g) page=abc. | a) page 1, size 25. b) one project, the second newest. c) 200. d) to g) 400 VALIDATION_FAILED. |  | Not run | §5.3: size 1–100, default 25. |
| TC-AGL-11.4-21 | View projects (API) | Non-member cannot reach an issue by URL | Issues API built (FR-ISS) | GET /issues/HRMS-5 as Hasan. | HRMS-5 | 404, no HRMS data. |  | Not run | FR-PRJ-04 scenario. Blocked: the issues API is not built yet. Tamper cases for NFR-SEC-04 are in AGL-34.4. |
| TC-AGL-11.4-22 | Edit project (API) | Manager edits the details | Case 01 done; AGL-11.2 merged | 1. PATCH /projects/QAPRJA as Rahim. 2. GET /projects/QAPRJA. | name "QA Project A edited", description "Edited", objectives "Edited", endDate 2027-02-01 | 1. 200 with the new values; key still QAPRJA. 2. Same values. |  | Not run | FR-PRJ-02. Only the fields sent change. |
| TC-AGL-11.4-23 | Edit project (API) | Admin edits a project of which Admin is not a member | Case 01 done; AGL-11.2 merged | PATCH /projects/QAPRJA as Admin. | description "Edited by Admin" | 200 with the new description. |  | Not run | §1.3. |
| TC-AGL-11.4-24 | Edit project (API) | Another project manager cannot edit | Case 01 done; AGL-11.2 merged | 1. PATCH /projects/QAPRJA as Sadia (not a member). 2. GET as Rahim. | name "Hacked" | 1. 404 NOT_FOUND. 2. Name unchanged. |  | Not run | §1.3 "own projects", BR-03 (non-member gets 404, not 403). |
| TC-AGL-11.4-25 | Edit project (API) | Team member cannot edit a project they belong to | Seed data; AGL-11.2 merged | 1. PATCH /projects/ECOM as Karim. 2. GET /projects/ECOM. | name "Hacked" | 1. 403 FORBIDDEN_ROLE. 2. Name still "E-Commerce Platform". |  | Not run | §1.3. ECOM is not changed. |
| TC-AGL-11.4-26 | Edit project (API) | Key cannot change | Case 01 done; AGL-11.2 merged | PATCH /projects/QAPRJA as Rahim, once per key. | key "QANEW", key "qaprja", key "QAPRJA" (same value) | 422 FIELD_IMMUTABLE each time. Key still QAPRJA. |  | Not run | FR-PRJ-02 scenario "Key cannot change", BR-14. |
| TC-AGL-11.4-27 | Edit project (API) | Invalid values on edit | Case 22 done (start 2026-12-10); AGL-11.2 merged | PATCH /projects/QAPRJA as Rahim, once per row. | a) endDate 2026-12-01 only. b) startDate 2026-02-30. c) name "". d) name null. e) name of 121 characters. | a) 422 VALIDATION_FAILED naming endDate (compared with the saved start date). b) to e) 400 VALIDATION_FAILED. Project unchanged. |  | Not run | §5.2. The AGL-11.2 code answers 422 for a) and 400 for the others. |
| TC-AGL-11.4-28 | Archive project (API) | Manager archives a project | AGL-11.2 merged; Rahim created QAARCH (dates 2026-12-10 to 2027-01-22) | 1. PATCH /projects/QAARCH as Rahim. 2. GET /projects/QAARCH. 3. GET /projects as Rahim. | isArchived true | 1. 200, isArchived true. 2. 200, isArchived true. 3. QAARCH is still listed, marked archived. |  | Not run | FR-PRJ-02. Do not archive ECOM or HRMS: there is no way to undo it. |
| TC-AGL-11.4-29 | Archive project (API) | Archived project is read-only | Case 28 done | PATCH /projects/QAARCH as Rahim, once per row. | a) name "Changed". b) isArchived false. c) description "Changed" as Admin. | 409 PROJECT_ARCHIVED each time. Project unchanged and still archived. |  | Not run | BR-15. |
| TC-AGL-11.4-30 | Archive project (API) | Team member cannot archive | Seed data; AGL-11.2 merged | 1. PATCH /projects/ECOM as Karim. 2. GET /projects/ECOM. | isArchived true | 1. 403 FORBIDDEN_ROLE. 2. isArchived false. |  | Not run | §1.3. |
| TC-AGL-11.4-31 | Archive project (API) | Issue in an archived project cannot be edited | Case 28 done; issues API built | Create an issue in QAARCH before archiving; after archiving, PATCH /issues/QAARCH-1. | priority HIGH | 409 PROJECT_ARCHIVED. |  | Not run | FR-PRJ-02 scenario "Archived project is read-only". Blocked: issues API not built. |
| TC-AGL-11.4-32 | Members (API) | Manager adds four members | Case 01 done; AGL-11.3 merged | 1. POST /projects/QAPRJA/members as Rahim with body {"userIds": [Karim, Hasan, Nila, Tomal ids]}. 2. GET /projects as each user. | Karim, Hasan, Nila, Tomal | 1. 200. 2. All four see QAPRJA in their project list. |  | Not run | FR-PRJ-03 scenario "Add four members". Body is a list of user ids (1 to 50). |
| TC-AGL-11.4-33 | Members (API) | List members | Case 32 done | GET /projects/QAPRJA/members as Karim, then as Sadia. | none | Karim: 200 with Rahim, Karim, Hasan, Nila, Tomal. Sadia (not a member): 404. |  | Not run | §5.3, BR-03. |
| TC-AGL-11.4-34 | Members (API) | A member of one project is added to another | Case 32 done | GET /projects as Karim. | none | Karim sees ECOM, HRMS and QAPRJA. |  | Not run | FR-PRJ-03 scenario "One person, several projects". |
| TC-AGL-11.4-35 | Members (API) | Only the manager or Admin manages members | Case 32 done | 1. POST /projects/QAPRJA/members as Karim (member). 2. As Sadia (not a member). 3. DELETE /projects/QAPRJA/members/{Hasan} as Karim. | add Farhan | 1. 403 FORBIDDEN_ROLE. 2. 404 NOT_FOUND. 3. 403 FORBIDDEN_ROLE. Members unchanged. |  | Not run | §1.3 "own projects", BR-03. |
| TC-AGL-11.4-36 | Members (API) | Admin manages members of any project | Case 32 done | POST /projects/QAPRJA/members as Admin, then DELETE the same user. | Farhan | Both succeed. Farhan sees QAPRJA after the add and not after the delete. |  | Not run | §1.3. |
| TC-AGL-11.4-37 | Members (API) | Invalid adds | Case 32 done | POST /projects/QAPRJA/members as Rahim, once per row. | a) Karim again. b) user id 999999. c) user id "abc". d) empty list []. e) DELETE /projects/QAPRJA/members/{Rahim} (the manager). | a) 200, Karim listed once. b) 422 VALIDATION_FAILED, field userIds, nobody added. c) 400 VALIDATION_FAILED. d) 400 VALIDATION_FAILED. e) 422 MANAGER_NOT_REMOVABLE. |  | Not run | Not in the SRS; expected results follow the AGL-11.3 code. Open questions 3 and 4 ask the BA to confirm. |
| TC-AGL-11.4-38 | Members (API) | Removed member loses access | Case 32 done | 1. DELETE /projects/QAPRJA/members/{Tomal} as Rahim. 2. As Tomal: GET /projects and GET /projects/QAPRJA. | Tomal | 1. Success. 2. QAPRJA not in Tomal's list; detail gives 404. |  | Not run | FR-PRJ-03, BR-03. |
| TC-AGL-11.4-39 | Members (API) | Removal unassigns issues and keeps history | Issues API built | Assign QAPRJA-1 to Karim, then remove Karim from QAPRJA. Open QAPRJA-1 and its activity. | Karim | QAPRJA-1 is unassigned; its history still shows Karim. |  | Not run | FR-PRJ-03 scenario "Removal keeps history and unassigns". Blocked: issues API not built. |
| TC-AGL-11.4-40 | Members (API) | Members of an archived project cannot change | Case 28 done; AGL-11.3 merged | POST /projects/QAARCH/members as Rahim, then DELETE a member. | Karim | 409 PROJECT_ARCHIVED for the add, and for DELETE /projects/QAARCH/members/{Karim}. Members unchanged. |  | Not run | BR-15. |
| TC-AGL-11.4-41 | Projects (screen) | Project list shows only own projects | Project screens built | Sign in as Hasan, then as Admin, and open the project list. | none | Hasan: ECOM only. Admin: every project. Archived projects are marked. |  | Not run | §5.4 "Project list". Blocked: no project screens yet. |
| TC-AGL-11.4-42 | Projects (screen) | Create a project on the screen | Project screens built | Sign in as Rahim, open the create form, fill in the data and save. Try again with key "E" and with key "ecom". | key QASCREEN, name "QA Screen", dates 2026-12-10 to 2027-01-22 | Saved and shown in the list. "E": a message under the key field. "ecom": a message that the key is taken. |  | Not run | Blocked: no project screens yet. |
| TC-AGL-11.4-43 | Projects (screen) | Team member does not see create, edit or member actions | Project screens built | Sign in as Karim and open the list and ECOM. | none | No create, edit, archive or add-member button. |  | Not run | §1.3. Blocked: no project screens yet. |
| TC-AGL-11.4-44 | Projects (screen) | Non-member opens a project URL | Project screens built | Sign in as Hasan and type the URL of HRMS. | HRMS | A "not found" page, no HRMS data. |  | Not run | FR-PRJ-04. Blocked: no project screens yet. |
| TC-AGL-11.4-45 | Projects (screen) | Edit, archive and manage members on the screen | Project screens built | Sign in as Rahim, edit QAPRJA, add and remove a member, archive QAARCH2. | QAPRJA, QAARCH2 | Changes are saved; the key field cannot be edited; an archived project offers no edit actions. |  | Not run | FR-PRJ-02, FR-PRJ-03. Blocked: no project screens yet. |

## Run history

| Run | Date | Build | Pass | Fail | Not run | Bugs | By |
| --- | --- | --- | --- | --- | --- | --- | --- |
| – | – | – | – | – | 45 | – | – |

**Current total (latest result per case): 0 pass, 0 fail, 45 not run, 45 cases.**

## Coverage

| Requirement | Cases |
| --- | --- |
| FR-PRJ-01 create a project | 01–14, 42 |
| FR-PRJ-02 edit and archive a project | 22–31, 45 |
| FR-PRJ-03 manage members | 17, 32–40, 45 |
| FR-PRJ-04 project-level access | 15–18, 21, 41, 44 |
| BR-03 non-members get 404 | 16, 18, 24, 33, 35, 38 |
| BR-14 project key format, unique ignoring case, fixed | 05–09, 13, 19, 26 |
| BR-15 archived project is read-only | 29, 31, 40 |
| §1.3 who may create, edit and manage members | 02, 03, 23, 25, 30, 35, 36, 43 |
| §5.3 /projects, /projects/{key}, /projects/{key}/members, page and size | 01–40 |

Not covered here: issues in projects (cases 21, 31 and 39 wait for the issues API), the project screens (cases 41 to 45 wait for the screens) and ID tampering (NFR-SEC-04, in AGL-34.4).

## Open questions for the BA

1. ClickUp AGL-11.4 says "Depends on AGL-11.1 to AGL-11.4", which includes this task. Should it be AGL-11.1 to AGL-11.3? It also lists two estimates (2 h and 4 h).
2. The SRS puts VALIDATION_FAILED under 400, but FR-PRJ-01 says a bad key gives 422. The code answers 422 for the key and 400 for other fields (cases 07, 08, 10, 11). Is that split intended?
3. Adding an existing member gives 200 with no second row, and an unknown or inactive user gives 422 (AGL-11.3 code, case 37). The SRS does not say; is that what you expect?
4. The AGL-11.3 code refuses to remove the project manager (422 MANAGER_NOT_REMOVABLE, case 37 e). The SRS does not say; is that the rule?
5. Can an archived project be un-archived, and by whom? The AGL-11.2 code has no way back (case 29).
6. Should an archived project stay in the project list, and should the list hide it by default (case 28)?
