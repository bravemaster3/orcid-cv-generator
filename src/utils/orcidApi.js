const ORCID_API_BASE = 'https://pub.orcid.org/v3.0'
const OPENALEX_API_BASE = 'https://api.openalex.org/works'

export async function fetchOrcidData(orcidId) {
  try {
    // Clean ORCID ID
    const cleanId = orcidId.replace(/\s+/g, '').trim()

    // /person holds the biography and links; /activities holds every activity
    // section (works, affiliations, funding, peer review, …) in one response.
    const [personResponse, activitiesResponse] = await Promise.all([
      fetch(`${ORCID_API_BASE}/${cleanId}/person`, { headers: { 'Accept': 'application/json' } }),
      fetch(`${ORCID_API_BASE}/${cleanId}/activities`, { headers: { 'Accept': 'application/json' } }),
    ])

    if (!personResponse.ok) {
      throw new Error('Failed to fetch ORCID data. Please check the ORCID ID.')
    }

    const [personData, activities] = await Promise.all([
      personResponse.json(),
      activitiesResponse.ok ? activitiesResponse.json() : {},
    ])

    const works = transformWorks(activities.works)
    const person = transformPerson(personData)

    // Enrich works with author/bibliographic data from OpenAlex (for works that have a DOI),
    // and resolve peer-review journal names, in parallel.
    const [enrichedWorks, peerReviews] = await Promise.all([
      enrichWorksWithOpenAlex(works, { orcidId: cleanId, name: person?.fullName }),
      resolvePeerReviewVenues(transformPeerReviews(activities['peer-reviews'])),
    ])

    return {
      person,
      profiles: transformProfiles(personData, cleanId),
      works: enrichedWorks,
      employment: transformEmployment(activities.employments),
      education: transformEducation(activities.educations),
      funding: transformFunding(activities.fundings),
      peerReviews,
      distinctions: transformAffiliations(activities.distinctions, 'distinction'),
      invitedPositions: transformAffiliations(activities['invited-positions'], 'invited-position'),
      memberships: transformAffiliations(activities.memberships, 'membership'),
      qualifications: transformAffiliations(activities.qualifications, 'qualification'),
      services: transformAffiliations(activities.services, 'service'),
      researchResources: transformResearchResources(activities['research-resources']),
    }
  } catch (error) {
    console.error('Error fetching ORCID data:', error)
    throw error
  }
}

/**
 * An author list as plain names. The record owner, recognised by ORCID iD, is
 * given their ORCID name so the templates find (and bold) them whatever
 * spelling the source uses.
 */
function authorNames(list, owner, getName, getOrcid) {
  const id = owner?.orcidId?.toLowerCase()
  return list.map(a => {
    const orcid = (getOrcid(a) || '').toLowerCase()
    return id && owner.name && orcid.endsWith(id) ? owner.name : getName(a)
  }).filter(Boolean)
}

const openAlexAuthors = (authorships, owner) =>
  authorNames(authorships || [], owner, a => a.author?.display_name, a => a.author?.orcid)

/** Creators of a DataCite DOI (datasets, figshare, ResearchGate, …), or []. */
async function dataCiteAuthors(doi, owner) {
  try {
    const res = await fetch(`https://api.datacite.org/dois/${encodeURIComponent(doi)}`)
    if (!res.ok) return []
    const creators = (await res.json())?.data?.attributes?.creators || []
    return authorNames(creators, owner,
      c => (c.givenName && c.familyName ? `${c.givenName} ${c.familyName}` : c.name),
      c => (c.nameIdentifiers || []).find(n => /orcid/i.test(n.nameIdentifierScheme || ''))?.nameIdentifier)
  } catch {
    return []
  }
}

async function enrichWorksWithOpenAlex(works, owner = {}) {
  // OpenAlex filter API accepts multiple DOIs in one request: filter=doi:url1|url2|...
  // Batches of 25 keep URLs well under ~1.5 KB, safely within OpenAlex's filter limits.
  // All batches fire in parallel — they cover disjoint DOIs so there is no rate-limit
  // concern and no need to delay between them.
  const BATCH_SIZE = 25

  const results = [...works]
  const worksWithDoi = works
    .map((work, index) => ({ work, index }))
    .filter(({ work }) => work.doi)

  if (worksWithDoi.length === 0) return results

  const batches = []
  for (let i = 0; i < worksWithDoi.length; i += BATCH_SIZE) {
    batches.push(worksWithDoi.slice(i, i + BATCH_SIZE))
  }

  await Promise.all(batches.map(async (batch) => {
    try {
      const doiFilter = batch.map(({ work }) => `https://doi.org/${work.doi}`).join('|')
      const url = `${OPENALEX_API_BASE}?filter=doi:${doiFilter}&select=doi,authorships,biblio,is_authors_truncated&per_page=200&mailto=contact@example.com`

      const res = await fetch(url)
      if (!res.ok) return

      const json = await res.json()
      for (const item of (json.results || [])) {
        const rawDoi = (item.doi || '').replace('https://doi.org/', '').toLowerCase()
        const match = batch.find(({ work }) => work.doi?.toLowerCase() === rawDoi)
        if (!match) continue

        let authors = openAlexAuthors(item.authorships, owner)
        // Lists of works carry at most 100 authors; the work itself has them all.
        if (item.is_authors_truncated) {
          try {
            const full = await fetch(`${OPENALEX_API_BASE}/doi:${encodeURIComponent(rawDoi)}?select=authorships&mailto=contact@example.com`)
            if (full.ok) authors = openAlexAuthors((await full.json()).authorships, owner)
          } catch {
            // keep the first 100
          }
        }
        const biblio = item.biblio || {}
        const pages = biblio.first_page && biblio.last_page
          ? `${biblio.first_page}–${biblio.last_page}`
          : (biblio.first_page || null)

        results[match.index] = {
          ...match.work,
          authors,
          volume: biblio.volume || null,
          issue: biblio.issue || null,
          pages,
        }
      }
    } catch {
      // keep original works on error
    }
  }))

  // DOIs OpenAlex does not know (DataCite DOIs: datasets, reports, …).
  await Promise.all(results.map(async (work, i) => {
    if (!work.doi || work.authors?.length) return
    const authors = await dataCiteAuthors(work.doi, owner)
    if (authors.length) results[i] = { ...work, authors }
  }))

  return results
}

function transformPerson(data) {
  if (!data) return null

  const name = data.name
  const biography = data.biography?.content
  const keywords = data.keywords?.keyword?.map(k => k.content) || []
  const emails = data.emails?.email?.map(e => e.email) || []

  return {
    firstName: name?.['given-names']?.value || '',
    lastName: name?.['family-name']?.value || '',
    fullName: `${name?.['given-names']?.value || ''} ${name?.['family-name']?.value || ''}`.trim(),
    biography,
    keywords,
    emails
  }
}

function transformWorks(data) {
  if (!data || !data.group) return []

  return data.group.map(group => {
    const work = group['work-summary']?.[0]
    if (!work) return null

    // Check group-level external IDs first (more complete), then fall back to work-summary level
    const groupIds = group['external-ids']?.['external-id'] || []
    const workIds = work['external-ids']?.['external-id'] || []
    const allIds = [...groupIds, ...workIds]
    const doiEntry = allIds.find(id => id['external-id-type'] === 'doi')
    const doi = doiEntry?.['external-id-value'] || null

    return {
      title: work.title?.title?.value || 'Untitled',
      journalTitle: work['journal-title']?.value,
      year: work['publication-date']?.year?.value,
      type: work.type,
      url: work.url?.value,
      doi,
      authors: [],
    }
  }).filter(Boolean)
}

function transformEmployment(data) {
  if (!data || !data['affiliation-group']) return []

  return data['affiliation-group'].map(group => {
    const emp = group.summaries?.[0]?.['employment-summary']
    if (!emp) return null

    return {
      role: emp['role-title'],
      organization: emp.organization?.name,
      startDate: formatDate(emp['start-date']),
      endDate: emp['end-date'] ? formatDate(emp['end-date']) : null,
      department: emp['department-name']
    }
  }).filter(Boolean)
}

function transformEducation(data) {
  if (!data || !data['affiliation-group']) return []

  return data['affiliation-group'].map(group => {
    const edu = group.summaries?.[0]?.['education-summary']
    if (!edu) return null

    return {
      title: edu['role-title'],
      organization: edu.organization?.name,
      startDate: formatDate(edu['start-date']),
      endDate: edu['end-date'] ? formatDate(edu['end-date']) : null,
      department: edu['department-name']
    }
  }).filter(Boolean)
}

function transformFunding(data) {
  if (!data || !data.group) return []

  return data.group.map(group => {
    const funding = group['funding-summary']?.[0]
    if (!funding) return null

    return {
      title: funding.title?.title?.value,
      organization: funding.organization?.name,
      startDate: formatDate(funding['start-date']),
      endDate: funding['end-date'] ? formatDate(funding['end-date']) : null,
      type: funding.type
    }
  }).filter(Boolean)
}

// Affiliation-style sections (distinctions, invited positions, memberships,
// qualifications, services) all share the same summary shape.
function transformAffiliations(data, summaryKey) {
  if (!data || !data['affiliation-group']) return []

  return data['affiliation-group'].map(group => {
    const item = group.summaries?.[0]?.[`${summaryKey}-summary`]
    if (!item) return null

    return {
      title: item['role-title'] || null,
      organization: item.organization?.name || null,
      department: item['department-name'] || null,
      startDate: formatDate(item['start-date']),
      endDate: item['end-date'] ? formatDate(item['end-date']) : null,
    }
  }).filter(item => item && (item.title || item.organization))
}

function transformResearchResources(data) {
  if (!data || !data.group) return []

  return data.group.map(group => {
    const rr = group['research-resource-summary']?.[0]
    const proposal = rr?.proposal
    if (!proposal) return null

    return {
      title: proposal.title?.title?.value || null,
      organization: (proposal.hosts?.organization || []).map(o => o.name).filter(Boolean).join(', ') || null,
      startDate: formatDate(proposal['start-date']),
      endDate: proposal['end-date'] ? formatDate(proposal['end-date']) : null,
    }
  }).filter(item => item && (item.title || item.organization))
}

// Peer reviews are grouped by venue (usually a journal ISSN). One CV entry per venue.
function transformPeerReviews(data) {
  if (!data || !data.group) return []

  return data.group.map(group => {
    const summaries = (group['peer-review-group'] || []).flatMap(g => g['peer-review-summary'] || [])
    if (summaries.length === 0) return null

    const groupId = summaries[0]['review-group-id']
      || group['external-ids']?.['external-id']?.[0]?.['external-id-value']
      || ''
    const years = summaries
      .map(s => parseInt(s['completion-date']?.year?.value))
      .filter(Boolean)
    const roles = [...new Set(summaries.map(s => s['reviewer-role']).filter(Boolean))]

    return {
      groupId,
      venue: null,
      organization: summaries.find(s => s['convening-organization']?.name)?.['convening-organization'].name || null,
      count: summaries.length,
      roles,
      startDate: years.length ? String(Math.min(...years)) : null,
      endDate: years.length ? String(Math.max(...years)) : null,
    }
  }).filter(Boolean)
}

// ORCID only stores the group id (e.g. "issn:2041-1723") for most peer reviews;
// look up the journal name on OpenAlex and fall back to the convening organization.
async function resolvePeerReviewVenues(reviews) {
  const BATCH_SIZE = 25
  const issnOf = r => (r.groupId.match(/^issn:(\d{4}-?\d{3}[\dXx])$/) || [])[1]?.toUpperCase()
  const issns = [...new Set(reviews.map(issnOf).filter(Boolean))]
  const names = {}

  const batches = []
  for (let i = 0; i < issns.length; i += BATCH_SIZE) batches.push(issns.slice(i, i + BATCH_SIZE))

  await Promise.all(batches.map(async (batch) => {
    try {
      const url = `https://api.openalex.org/sources?filter=issn:${batch.join('|')}&select=display_name,issn&per_page=200&mailto=contact@example.com`
      const res = await fetch(url)
      if (!res.ok) return
      const json = await res.json()
      for (const source of (json.results || [])) {
        for (const issn of (source.issn || [])) names[issn.toUpperCase()] = source.display_name
      }
    } catch {
      // fall back to organization names below
    }
  }))

  return reviews
    .map(r => ({
      ...r,
      venue: names[issnOf(r)] || r.organization || r.groupId.replace(/^[a-z-]+:/i, '') || 'Peer review',
    }))
    .sort((a, b) => b.count - a.count || a.venue.localeCompare(b.venue))
}

// ORCID iD, personal websites and other researcher identifiers (Scopus, ResearcherID, …).
function transformProfiles(data, orcidId) {
  const profiles = [{ label: 'ORCID', url: `https://orcid.org/${orcidId}` }]

  for (const link of data?.['researcher-urls']?.['researcher-url'] || []) {
    const url = link.url?.value
    if (url) profiles.push({ label: link['url-name'] || 'Website', url })
  }
  for (const id of data?.['external-identifiers']?.['external-identifier'] || []) {
    const url = id['external-id-url']?.value
    const label = id['external-id-type']
    if (url && label) profiles.push({ label: `${label}: ${id['external-id-value']}`, url })
  }

  return profiles
}

function formatDate(dateObj) {
  if (!dateObj) return null

  const year = dateObj.year?.value
  const month = dateObj.month?.value

  if (!year) return null
  if (!month) return year

  return `${month}/${year}`
}
