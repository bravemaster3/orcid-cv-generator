import { buildModernMinimalWord, PHOTO as MODERN_PHOTO } from './ModernMinimalWord'
import { buildAcademicClassicWord, PHOTO as ACADEMIC_PHOTO } from './AcademicClassicWord'
import { buildProfessionalWord, PHOTO as PROFESSIONAL_PHOTO } from './ProfessionalWord'
import { buildExecutiveWord, PAGE_DECOR as EXECUTIVE_DECOR, PHOTO as EXECUTIVE_PHOTO } from './ExecutiveWord'
import { buildTimelineWord, PHOTO as TIMELINE_PHOTO } from './TimelineWord'
import { buildSwissMinimalWord, PAGE_DECOR as SWISS_DECOR, PHOTO as SWISS_PHOTO } from './SwissMinimalWord'

export const wordTemplates = {
  'modern-minimal':   { build: buildModernMinimalWord,   circularPhoto: true, photo: MODERN_PHOTO  },
  'academic-classic': { build: buildAcademicClassicWord, circularPhoto: false, photo: ACADEMIC_PHOTO, fonts: ['DejaVu Serif'] },
  'professional':     { build: buildProfessionalWord,     circularPhoto: false, photo: PROFESSIONAL_PHOTO },
  'executive':        { build: buildExecutiveWord,        circularPhoto: false, photo: EXECUTIVE_PHOTO, pageDecor: EXECUTIVE_DECOR },
  'timeline':         { build: buildTimelineWord,        circularPhoto: true, photo: TIMELINE_PHOTO  },
  'swiss-minimal':    { build: buildSwissMinimalWord,    circularPhoto: false, photo: SWISS_PHOTO, pageDecor: SWISS_DECOR },
}
