import { Language } from '../types/language.type';

export interface Profile {
  id: number;
  baseCurrency: string;
  language: Language;
  onboardingCompleted: boolean;
  lastBackupAt: Date | null;
  /* GLOSSARY.md, Default Account: absent when none is chosen. One reference
     here, not a flag per Account, so there can never be two. */
  defaultAccountId?: number;
}
