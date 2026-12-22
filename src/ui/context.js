import { createContext, useContext, useEffect, useState } from 'react';

export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

/** Subscribe a screen to a TripController. Returns its state, or null while the network is not started. */
export function useTrip(controller) {
  const [state, setState] = useState(() => controller?.getState() ?? null);
  useEffect(() => {
    if (!controller) {
      setState(null);
      return undefined;
    }
    setState(controller.getState());
    return controller.subscribe(setState);
  }, [controller]);
  return state;
}
