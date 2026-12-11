/**
 * Who may do what with a page. Pure decision functions (the route collects the facts, see routes/pages.ts).
 *
 * Workspace pages (no project): readable by every signed-in user, editable by the author and administrators.
 * Project pages: readable with BROWSE_PROJECTS, editable with EDIT_ISSUES on the project. A locked project page
 * is editable only by its author (who still needs EDIT_ISSUES), administrators and project administrators.
 */
export interface PageFacts {
  /** the page belongs to a project (false = workspace page) */
  inProject: boolean;
  isAuthor: boolean;
  /** global administrator */
  isAdmin: boolean;
  /** PROJECT_ADMIN on the page's project */
  isProjectAdmin: boolean;
  /** EDIT_ISSUES on the page's project */
  canEditInProject: boolean;
  locked: boolean;
}

export function canEditPage(f: PageFacts): boolean {
  if (f.isAdmin) return true;
  if (!f.inProject) return f.isAuthor;
  if (f.isProjectAdmin) return true;
  if (!f.canEditInProject) return false;
  return f.locked ? f.isAuthor : true;
}

/** Locking and unlocking: the author and administrators only. */
export function canLockPage(f: PageFacts): boolean {
  if (f.isAdmin) return true;
  if (!f.inProject) return f.isAuthor;
  return f.isProjectAdmin || (f.isAuthor && f.canEditInProject);
}

/** Deleting other people's comments and similar moderation. */
export function canModeratePage(f: PageFacts): boolean {
  return f.isAdmin || (f.inProject && f.isProjectAdmin);
}

/**
 * Per-page restrictions (table `page_restrictions`, see docs/pages.md). They are checked on top of the project rules.
 * `hasView` / `hasEdit`: the page has at least one restriction of that kind; `listedView` / `listedEdit`: the caller is
 * named, directly or through a group, in a restriction of that kind.
 */
export interface RestrictionFacts {
  hasView: boolean;
  hasEdit: boolean;
  listedView: boolean;
  listedEdit: boolean;
}

export const NO_RESTRICTIONS: RestrictionFacts = { hasView: false, hasEdit: false, listedView: false, listedEdit: false };

/**
 * Seeing a page. Restrictions only narrow: the caller must already be allowed to browse the space (the route checks
 * that). With a view restriction only the author, administrators and the people or groups listed (for viewing or for
 * editing) see the page.
 */
export function canViewPage(f: PageFacts, r: RestrictionFacts): boolean {
  if (f.isAdmin || f.isAuthor) return true;
  if (!r.hasView) return true;
  return r.listedView || r.listedEdit;
}

/**
 * Editing a page with restrictions. Without an edit restriction the normal rules apply. With one, only the author,
 * administrators, project administrators and the listed people may edit; in a project the listed people still need
 * EDIT_ISSUES there. On a workspace page the list is what grants the right (the normal rule is author-only). A lock
 * keeps its meaning and still limits editing to the author and administrators.
 */
export function canEditPageRestricted(f: PageFacts, r: RestrictionFacts): boolean {
  if (!canViewPage(f, r)) return false;
  if (f.isAdmin) return true;
  if (!r.hasEdit) return canEditPage(f);
  const projectAdmin = f.inProject && f.isProjectAdmin;
  if (!(f.isAuthor || projectAdmin || r.listedEdit)) return false;
  if (f.inProject && !projectAdmin && !f.canEditInProject) return false;
  if (f.locked && !f.isAuthor && !projectAdmin) return false;
  return true;
}

/** Changing the restrictions of a page: whoever may lock it, and only while they can see it. */
export function canManageRestrictions(f: PageFacts, r: RestrictionFacts): boolean {
  return canViewPage(f, r) && canLockPage(f);
}

/**
 * Inheritance down a branch. A restriction on a page applies to every page below it: the pages above (`ancestors`, any
 * order) can only narrow what the page itself allows, never widen it. Each ancestor is judged with its own author and its
 * own lists; administrators pass everything.
 */
export interface ChainLink {
  /** the caller wrote that ancestor */
  isAuthor: boolean;
  r: RestrictionFacts;
}

export function canViewInherited(f: PageFacts, own: RestrictionFacts, ancestors: ChainLink[]): boolean {
  if (f.isAdmin) return true;
  return canViewPage(f, own) && ancestors.every((a) => canViewPage({ ...f, isAuthor: a.isAuthor }, a.r));
}

export function canEditInherited(f: PageFacts, own: RestrictionFacts, ancestors: ChainLink[]): boolean {
  if (f.isAdmin) return true;
  if (!canViewInherited(f, own, ancestors)) return false;
  if (!canEditPageRestricted(f, own)) return false;
  const projectAdmin = f.inProject && f.isProjectAdmin;
  return ancestors.every((a) => !a.r.hasEdit || a.isAuthor || projectAdmin || a.r.listedEdit);
}

export function canManageInherited(f: PageFacts, own: RestrictionFacts, ancestors: ChainLink[]): boolean {
  return canViewInherited(f, own, ancestors) && canLockPage(f);
}
