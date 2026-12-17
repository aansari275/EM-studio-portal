import { useQuery } from '@tanstack/react-query';
import { getCompanyProfiles, type CompanyProfiles } from './companyProfiles';

/** One read, shared by the tray, the link editor and My links. */
export function useCompanyProfiles() {
  return useQuery<CompanyProfiles>({
    queryKey: ['company-profiles'],
    queryFn: getCompanyProfiles,
    staleTime: 60_000,
  });
}
