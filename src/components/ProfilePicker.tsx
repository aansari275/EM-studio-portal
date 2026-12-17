import { PROFILE_KINDS, type CompanyProfiles } from '../lib/companyProfiles';

/**
 * Which company profile goes with a link: none, or one of the two versions.
 * A version with no PDF uploaded yet is shown but cannot be picked.
 */
export function ProfilePicker({ value, onChange, profiles, className = '' }: {
  value: string;
  onChange: (key: string) => void;
  profiles: CompanyProfiles | undefined;
  className?: string;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Company profile" className={className}>
      <option value="">No company profile</option>
      {PROFILE_KINDS.map((k) => (
        <option key={k.key} value={k.key} disabled={!profiles?.[k.key] && value !== k.key}>
          Profile: {k.label}{profiles && !profiles[k.key] ? ' (no PDF yet)' : ''}
        </option>
      ))}
    </select>
  );
}
