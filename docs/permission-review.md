# Permission review and project permissions

## Permission review (administrators)

`Administration > Security > Permission review` (`/admin/permission-review`) answers "who has access to which project, and how did they get it?" for access reviews and security audits.
It needs the system administrator permission.

- **One row per project:** permission scheme, how many people have access, how many of them administer the project, how many permissions are granted straight to people, and whether the project is open to anyone or to every signed-in user. A badge shows the most serious finding.
- **Findings** (most serious first): anyone, also without signing in, may write (high); a public project that anyone may browse; every signed-in user may write; deactivated accounts that still hold access; permissions granted directly to people instead of roles or groups; groups with permissions but no members; roles in the scheme that nobody holds in this project; many project administrators; a project without a scheme.
- **Click a project** for everyone with access: a matrix (browse, create, edit, transition, delete, admin) and the way each person got it: project role (also *through* a group), group, directly, as project lead. Expand a person for every permission and its source.
- **CSV:** "Export all projects" (summary with findings) and "Export this project" (one row per person, permission and source).

API: `GET /rest/api/2/admin/reports/permission-review` and `GET /rest/api/2/admin/reports/permission-review/{KEY}`, both with `?format=csv`.
The logic is `packages/api/src/admin/permission-review.ts` (pure, covered by tests).

## Other access reports

All need the system administrator permission and accept `?format=csv`.

- **Everything one person can access:** `GET /rest/api/2/admin/reports/user-access/{userId}` lists projects with the permissions and how they were obtained, groups, and restricted pages the person can open.
- **Groups:** `GET /rest/api/2/admin/reports/groups` shows each group with its members and the projects it gives access to.
- **Inactive accounts:** `GET /rest/api/2/admin/reports/inactive-users?days=90` lists accounts with no activity (issues or comments) in that period.
- **Restricted pages:** `GET /rest/api/2/admin/reports/restricted-pages` lists pages with restrictions and who may open them.

The per-project report above can also be opened by a project administrator of that project. Note that the default permission scheme grants project administration only to the administrators group; grant it to the project lead in the scheme if project leads should run reviews.

## Access review campaigns (sign-off)

`Administration > Security > Access reviews` (`/admin/access-reviews`) records a review of one project:

1. **Start a review:** choose a project, a title and an optional due date. Veqsio saves a snapshot of everyone who has access and how.
2. **Decide:** for each person the reviewer chooses **Keep** or **Revoke** and may add a comment. The name and time of the decision are stored.
3. **Close** the review. A closed review cannot be changed.
4. **Decision log (CSV)** exports every person, their access, the decision, the comment, who decided and when.

Decisions are a record only: nothing is removed automatically. Act on the "Revoke" list in the project permissions. Starting and closing a review are written to the audit log.
Sysadmins and project administrators of the project can run reviews.

API: `POST/GET /rest/api/2/admin/access-reviews`, `GET .../{id}` (`?format=csv`), `PUT .../{id}/items/{itemId}` (`keep` or `revoke`, comment), `POST .../{id}/close`.
Not built yet: reminders, e-mail export, recurring reviews, issue security levels in the review.

## Project permissions (project settings)

`Project settings > Access > Permissions` shows the permission scheme of the project as Jira does: permissions grouped (Project, Issues, Comments, Attachments, Time tracking, Administration), each with a description and **Granted to** (roles with their member count, groups, people, project lead, every signed-in user, anyone).

System administrators can also change it here: **Grant** and remove holders per permission, **Use a different scheme**, and **Permission helper** (why can this person do this here). A shared scheme is edited as a **private copy for this project** by default, or for all projects that use it, on request.
Project administrators who are not system administrators see the screen read-only, because a scheme is shared between projects.

The other screens in the same section: **Users and roles** (roles with their users and groups, "Add users to a role", search that works with any number of people), **Issue security**, **Notifications** (the rules that apply to the project), and under General **Audit log** (changes to the project and its issues), **Re-index** (Veqsio searches the database directly, so this refreshes cached data) and **Archive and delete**.

API: `GET /rest/api/2/project/{key}/permissions`, `POST .../permissions/grant|revoke`, `GET .../audit`, `POST .../reindex`, `GET .../notifications`.
Default group names are `veqsio-administrators`, `veqsio-developers` and `veqsio-users` (migration 0043 renames the former `jira-*` groups when the new names are free).
