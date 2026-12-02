'use client';

import { useState } from 'react';
import { Search, Phone, Mail, User, Users, Clock } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Table, Td, Th } from '@/components/ui/Table';
import { Initials, StaffPage, StaffPageHeader } from '@/components/staff/StaffUI';
import type { StaffFamilyContact } from '@/lib/supabase/ownerQueries';

const RTF = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

function relativeTime(iso: string | null): string {
  if (!iso) return 'No sessions yet';
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return 'just now';
  if (abs < 3600) return RTF.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return RTF.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 7) return RTF.format(Math.round(diff / 86400), 'day');
  if (abs < 86400 * 30) return RTF.format(Math.round(diff / (86400 * 7)), 'week');
  if (abs < 86400 * 365) return RTF.format(Math.round(diff / (86400 * 30)), 'month');
  return RTF.format(Math.round(diff / (86400 * 365)), 'year');
}

interface Props {
  families: StaffFamilyContact[];
}

export function StaffFamiliesContent({ families }: Props) {
  const [search, setSearch] = useState('');

  const filtered = search.trim()
    ? families.filter(f => {
        const q = search.toLowerCase();
        const parentName = `${f.parentFirstName} ${f.parentLastName}`.toLowerCase();
        const kidNames = f.kids.map(k => `${k.firstName} ${k.lastName}`.toLowerCase()).join(' ');
        return (
          parentName.includes(q) ||
          kidNames.includes(q) ||
          (f.parentEmail ?? '').toLowerCase().includes(q) ||
          (f.parentPhone ?? '').includes(q)
        );
      })
    : families;

  return (
    <StaffPage>
      <StaffPageHeader
        eyebrow="Contact directory"
        title="Families"
        description={`${families.length} famil${families.length !== 1 ? 'ies' : 'y'} · Contact directory`}
      />

      {/* Search */}
      <div className="relative w-full max-w-sm">
        <Search
          size={15}
          aria-hidden="true"
          className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-3"
        />
        <label htmlFor="families-search" className="sr-only">Search families</label>
        <input
          id="families-search"
          type="search"
          placeholder="Search by name, email, or phone…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="st-field pl-10"
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={<Users size={20} />} title={search ? 'No families match your search.' : 'No families found.'}>
          {search ? 'Try a different name, email or phone number.' : 'Families appear here once they sign up.'}
        </EmptyState>
      ) : (
        <Table caption="Families">
          <thead>
            <tr>
              <Th>Parent</Th>
              <Th>Contact</Th>
              <Th>Athletes</Th>
              <Th>Last Session</Th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(f => (
              <tr key={f.familyId}>
                <Td>
                  <div className="flex items-center gap-3">
                    <Initials name={`${f.parentFirstName} ${f.parentLastName}`} />
                    <span className="font-semibold text-cream-light">
                      {f.parentFirstName} {f.parentLastName}
                    </span>
                  </div>
                </Td>

                <Td>
                  <div className="grid gap-1">
                    <div className="flex items-center gap-1.5 text-xs text-fg-2">
                      <Mail size={12} className="flex-shrink-0 text-fg-3" aria-hidden="true" />
                      <a
                        href={`mailto:${f.parentEmail}`}
                        className="max-w-[220px] truncate transition-colors hover:text-gold"
                      >
                        {f.parentEmail}
                      </a>
                    </div>
                    {f.parentPhone ? (
                      <div className="flex items-center gap-1.5 text-xs text-fg-2">
                        <Phone size={12} className="flex-shrink-0 text-fg-3" aria-hidden="true" />
                        <a href={`tel:${f.parentPhone}`} className="transition-colors hover:text-gold">
                          {f.parentPhone}
                        </a>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-xs text-fg-4">
                        <Phone size={12} aria-hidden="true" />
                        <span>No phone on file</span>
                      </div>
                    )}
                  </div>
                </Td>

                <Td>
                  {f.kids.length === 0 ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-fg-4">
                      <User size={12} aria-hidden="true" />
                      No athletes
                    </span>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {f.kids.map(k => (
                        <Badge key={k.id} tone="neutral" pill>
                          {k.firstName} {k.lastName}
                          {k.ageGroup && <span className="text-fg-3">({k.ageGroup})</span>}
                        </Badge>
                      ))}
                    </div>
                  )}
                </Td>

                <Td>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-fg-2">
                    <Clock size={12} className="flex-shrink-0 text-fg-3" aria-hidden="true" />
                    {relativeTime(f.lastSessionDate)}
                  </span>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </StaffPage>
  );
}
