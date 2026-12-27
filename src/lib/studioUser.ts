/** Who works in the studio: her Google login on the studio's own site, her ERP login inside the ERP. */
export type StudioUser = { uid: string; email: string | null; getIdToken: (fresh?: boolean) => Promise<string> };

/** Where a person's own number is kept beside their address, most used first. No uid field: it is the document's own name. */
export const EM_USERS: { name: string; email: string; uid?: string }[] = [
  { name: 'studio_bg_drafts', email: 'updatedBy' },
  { name: 'studio_custom_rugs', email: 'createdBy', uid: 'createdByUid' },
  { name: 'studio_sample_dispatches', email: 'createdBy', uid: 'createdByUid' },
];
