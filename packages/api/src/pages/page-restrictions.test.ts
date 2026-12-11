import { describe, expect, test } from 'bun:test';
import { NO_RESTRICTIONS, canEditPageRestricted, canManageRestrictions, canViewPage, type PageFacts, type RestrictionFacts } from './rules';

const facts = (o: Partial<PageFacts> = {}): PageFacts => ({ inProject: true, isAuthor: false, isAdmin: false, isProjectAdmin: false, canEditInProject: true, locked: false, ...o });
const r = (o: Partial<RestrictionFacts> = {}): RestrictionFacts => ({ ...NO_RESTRICTIONS, ...o });

describe('canViewPage', () => {
  test('no restriction: everyone who can browse sees it', () => expect(canViewPage(facts(), r())).toBe(true));
  test('view restriction hides it from people who are not listed', () => expect(canViewPage(facts(), r({ hasView: true }))).toBe(false));
  test('listed for viewing or editing sees it', () => {
    expect(canViewPage(facts(), r({ hasView: true, listedView: true }))).toBe(true)
    expect(canViewPage(facts(), r({ hasView: true, listedEdit: true }))).toBe(true)
  });
  test('author and administrators always see it', () => {
    expect(canViewPage(facts({ isAuthor: true }), r({ hasView: true }))).toBe(true)
    expect(canViewPage(facts({ isAdmin: true }), r({ hasView: true }))).toBe(true)
  });
  test('an edit restriction alone does not hide the page', () => expect(canViewPage(facts(), r({ hasEdit: true }))).toBe(true));
});

describe('canEditPageRestricted', () => {
  test('no restriction behaves like the normal rules', () => {
    expect(canEditPageRestricted(facts(), r())).toBe(true)
    expect(canEditPageRestricted(facts({ canEditInProject: false }), r())).toBe(false)
    expect(canEditPageRestricted(facts({ inProject: false }), r())).toBe(false)
  });
  test('edit restriction: only listed, author, project admin, admin', () => {
    const e = r({ hasEdit: true })
    expect(canEditPageRestricted(facts(), e)).toBe(false)
    expect(canEditPageRestricted(facts(), r({ hasEdit: true, listedEdit: true }))).toBe(true)
    expect(canEditPageRestricted(facts({ isAuthor: true }), e)).toBe(true)
    expect(canEditPageRestricted(facts({ isProjectAdmin: true }), e)).toBe(true)
    expect(canEditPageRestricted(facts({ isAdmin: true }), e)).toBe(true)
  });
  test('in a project the listed person still needs EDIT_ISSUES', () => {
    expect(canEditPageRestricted(facts({ canEditInProject: false }), r({ hasEdit: true, listedEdit: true }))).toBe(false)
  });
  test('on a workspace page the list grants the right', () => {
    expect(canEditPageRestricted(facts({ inProject: false, canEditInProject: false }), r({ hasEdit: true, listedEdit: true }))).toBe(true)
    expect(canEditPageRestricted(facts({ inProject: false, canEditInProject: false }), r({ hasEdit: true }))).toBe(false)
  });
  test('a lock still limits editing to the author', () => {
    expect(canEditPageRestricted(facts({ locked: true }), r({ hasEdit: true, listedEdit: true }))).toBe(false)
    expect(canEditPageRestricted(facts({ locked: true, isAuthor: true }), r({ hasEdit: true }))).toBe(true)
  });
  test('a page hidden from the caller cannot be edited', () => {
    expect(canEditPageRestricted(facts(), r({ hasView: true }))).toBe(false)
  });
});

describe('canManageRestrictions', () => {
  test('author, project admin and admin; not an ordinary editor', () => {
    expect(canManageRestrictions(facts({ isAuthor: true }), r())).toBe(true)
    expect(canManageRestrictions(facts({ isProjectAdmin: true }), r())).toBe(true)
    expect(canManageRestrictions(facts({ isAdmin: true }), r())).toBe(true)
    expect(canManageRestrictions(facts(), r())).toBe(false)
  });
  test('a project admin who cannot see the page cannot change it', () => {
    expect(canManageRestrictions(facts({ isProjectAdmin: true }), r({ hasView: true }))).toBe(false)
  });
});

import { canEditInherited, canManageInherited, canViewInherited, type ChainLink } from './rules';

const link = (o: Partial<ChainLink> = {}, rr: Partial<RestrictionFacts> = {}): ChainLink => ({ isAuthor: false, r: r_(rr), ...o });
const r_ = (o: Partial<RestrictionFacts> = {}): RestrictionFacts => ({ ...NO_RESTRICTIONS, ...o });

describe('inheritance down a branch', () => {
  test('a page under a hidden parent is hidden too', () => {
    expect(canViewInherited(facts(), NO_RESTRICTIONS, [link({}, { hasView: true })])).toBe(false)
  });
  test('listed on the parent sees the child; being listed only on the child does not widen', () => {
    expect(canViewInherited(facts(), NO_RESTRICTIONS, [link({}, { hasView: true, listedView: true })])).toBe(true)
    expect(canViewInherited(facts(), r_({ hasView: true, listedView: true }), [link({}, { hasView: true })])).toBe(false)
  });
  test('the author of the parent passes the parent, the author of the child does not pass the parent', () => {
    expect(canViewInherited(facts(), NO_RESTRICTIONS, [link({ isAuthor: true }, { hasView: true })])).toBe(true)
    expect(canViewInherited(facts({ isAuthor: true }), NO_RESTRICTIONS, [link({}, { hasView: true })])).toBe(false)
  });
  test('a child can narrow further', () => {
    expect(canViewInherited(facts(), r_({ hasView: true }), [link({}, { hasView: true, listedView: true })])).toBe(false)
  });
  test('administrators see and edit everything', () => {
    expect(canViewInherited(facts({ isAdmin: true }), NO_RESTRICTIONS, [link({}, { hasView: true })])).toBe(true)
    expect(canEditInherited(facts({ isAdmin: true }), NO_RESTRICTIONS, [link({}, { hasEdit: true })])).toBe(true)
  });
  test('an edit list on the parent limits editing below it', () => {
    expect(canEditInherited(facts(), NO_RESTRICTIONS, [link({}, { hasEdit: true })])).toBe(false)
    expect(canEditInherited(facts(), NO_RESTRICTIONS, [link({}, { hasEdit: true, listedEdit: true })])).toBe(true)
    expect(canEditInherited(facts(), NO_RESTRICTIONS, [link({ isAuthor: true }, { hasEdit: true })])).toBe(true)
    expect(canEditInherited(facts({ isProjectAdmin: true }), NO_RESTRICTIONS, [link({}, { hasEdit: true })])).toBe(true)
  });
  test('an edit list on the parent does not widen: listing on the parent alone cannot beat the normal rules', () => {
    expect(canEditInherited(facts({ canEditInProject: false }), NO_RESTRICTIONS, [link({}, { hasEdit: true, listedEdit: true })])).toBe(false)
  });
  test('managing needs sight of the whole branch', () => {
    expect(canManageInherited(facts({ isAuthor: true }), NO_RESTRICTIONS, [link({}, { hasView: true })])).toBe(false)
    expect(canManageInherited(facts({ isAuthor: true }), NO_RESTRICTIONS, [link({}, {})])).toBe(true)
  });
  test('no ancestors behaves like the single page rules', () => {
    expect(canEditInherited(facts(), NO_RESTRICTIONS, [])).toBe(true)
    expect(canViewInherited(facts(), r_({ hasView: true }), [])).toBe(false)
  });
});
