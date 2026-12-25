import { useEffect, useState } from 'react';
import {
  readFollowedShelves,
  subscribeFollowedShelves,
  type FollowedShelvesState,
} from '../sharing/followedShelves.ts';

export function useFollowedShelves(): FollowedShelvesState {
  const [state, setState] = useState<FollowedShelvesState>(() => readFollowedShelves());

  useEffect(() => subscribeFollowedShelves(() => {
    setState(readFollowedShelves());
  }), []);

  return state;
}
