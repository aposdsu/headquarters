"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * A tab kept in the address (`?tab=done`), so it survives a refresh and a
 * shared link. With no usable `tab` in the address, `opened` is the tab shown;
 * it's `first` unless something else, like a task in a panel, says better.
 * Choosing `first` takes `tab` out of the address, unless `opened` isn't
 * `first`, where it would open the other one.
 */
export function useAddressTab<T extends string>(
  tabs: readonly T[],
  first: T,
  opened: T = first,
): [T, (tab: T) => void] {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const asked = params.get("tab");
  const tab = tabs.find((t) => t === asked) ?? opened;
  function choose(next: T) {
    const query = new URLSearchParams(params);
    if (next === first && opened === first) query.delete("tab");
    else query.set("tab", next);
    const text = query.toString();
    router.replace(text ? `${path}?${text}` : path, { scroll: false });
  }
  return [tab, choose];
}
