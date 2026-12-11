// Extra ORCID sections that share one generic shape: each item has a title,
// an organization line and a date range. Adding a section here makes it show up
// in the section picker, the item editor and every PDF/Word template.
// `key` is both the field on orcidData and the selection key.
export const EXTRA_SECTIONS = [
  {
    key: 'peerReviews',
    label: 'Peer Review',
    cvTitle: 'Peer Review',
    description: 'Journals and venues you have reviewed for',
  },
  {
    key: 'distinctions',
    label: 'Distinctions',
    cvTitle: 'Awards & Distinctions',
    description: 'Awards, prizes and honours',
  },
  {
    key: 'invitedPositions',
    label: 'Invited Positions',
    cvTitle: 'Invited Positions',
    description: 'Visiting and honorary positions',
  },
  {
    key: 'memberships',
    label: 'Memberships',
    cvTitle: 'Professional Memberships',
    description: 'Societies and professional bodies',
  },
  {
    key: 'qualifications',
    label: 'Qualifications',
    cvTitle: 'Qualifications & Certifications',
    description: 'Professional qualifications and certificates',
  },
  {
    key: 'services',
    label: 'Service',
    cvTitle: 'Service',
    description: 'Committees, boards and other service',
  },
  {
    key: 'researchResources',
    label: 'Research Resources',
    cvTitle: 'Research Resources',
    description: 'Facilities, collections and infrastructure used',
  },
  {
    key: 'profiles',
    label: 'Online Profiles',
    cvTitle: 'Online Profiles',
    description: 'ORCID iD, websites and researcher identifiers',
    defaultOn: false,   // listed in the picker, but not pre-selected
  },
]
