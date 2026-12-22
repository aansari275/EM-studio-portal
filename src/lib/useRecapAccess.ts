import { useQuery } from '@tanstack/react-query';
import { currentUserUid } from './auth';
import { mayOpenRecaps } from './recapIO';

/** Whether this login may open the meeting recaps, as the ERP answers it. Asked once an hour; the ERP checks every request anyway. */
export const useRecapAccess = () => useQuery({ queryKey: ['recap-access', currentUserUid()], queryFn: mayOpenRecaps, staleTime: 60 * 60_000, retry: 2 });
