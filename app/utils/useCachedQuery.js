// Screen data loading with the offline cache (see app/queryClient.js).
//
//   const { data, loading, fatalError, refreshing, onRefresh, retry } =
//     useCachedQuery('student-fees', async ({ user, previous }) => { ... });
//
// - Keyed per signed-in user, so accounts never see each other's data.
// - Shows the saved copy straight away (also offline) and refreshes it in the
//   background when online.
// - `user` comes from the session saved on the phone, so it works offline
//   (supabase.auth.getUser() needs the network; don't call it in loaders).
// - `previous` is the last saved result, for keepGood() below.
import { useCallback, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from '@react-navigation/native';
import { useUser } from '../context/UserContext';

export function useCachedQuery(name, load, { refetchOnFocus = false, extraKey = [] } = {}) {
  const { session } = useUser();
  const user = session?.user ?? null;
  const uid = user?.id;
  const queryClient = useQueryClient();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const queryKey = useMemo(() => [name, uid, ...extraKey], [name, uid, JSON.stringify(extraKey)]);

  const loadRef = useRef(load);
  loadRef.current = load;

  const query = useQuery({
    queryKey,
    enabled: !!uid,
    queryFn: () => loadRef.current({ user, previous: queryClient.getQueryData(queryKey) }),
  });

  // Reload when the screen comes back into view (skips the first focus,
  // which the mount already covers).
  const focusedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!refetchOnFocus) return;
    if (focusedOnce.current) query.refetch();
    focusedOnce.current = true;
  }, [refetchOnFocus, query.refetch]));

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try { await query.refetch(); } finally { setRefreshing(false); }
  }, [query.refetch]);
  const retry = useCallback(() => { query.refetch(); }, [query.refetch]);

  const setData = useCallback(
    (updater) => queryClient.setQueryData(queryKey, (old) => (old === undefined ? old : updater(old))),
    [queryClient, queryKey],
  );

  const hasData = query.data !== undefined;
  // Nothing saved and the load failed or is waiting for a connection.
  const fatalError = !hasData && (!uid || query.isError || query.fetchStatus === 'paused');

  return {
    data: query.data,
    error: query.error,
    loading: !hasData && !fatalError,
    fatalError,
    refreshing,
    onRefresh,
    retry,
    refetch: query.refetch,
    setData,
    queryKey,
    user,
  };
}

/**
 * For screens that load several parts as { value } | { error }: a part that
 * failed this time keeps its last good value, so going offline doesn't turn
 * saved data into "Couldn't load".
 */
export function keepGood(now, prev) {
  if (!now?.error || !prev || prev.error) return now;
  return prev;
}
