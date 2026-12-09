'use client';
import { createContext, useContext } from 'react';
import type { Account, Room, GroupSummary } from './social';
import type { Profile } from './timeline';
export interface SocialContextValue {
  account: Account;
  groups: GroupSummary[];
  room: Room | null;
  openAccount: (profile: Profile, reset: () => void) => void;
  openShare: (profile: Profile) => void;
  refresh: () => Promise<void>;
}
export const SocialContext = createContext<SocialContextValue | null>(null);
export function useSocial() {
  const value = useContext(SocialContext);
  if (!value) throw new Error('Social provider is missing');
  return value;
}
