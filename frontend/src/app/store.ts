import { configureStore } from '@reduxjs/toolkit';
import navigationSlice from '../features/navigation/navigationSlice';
import sessionSlice from '../features/session/sessionSlice';

export function createStore(token: string | null = null) {
  return configureStore({
    reducer: {
      [navigationSlice.reducerPath]: navigationSlice.reducer,
      [sessionSlice.reducerPath]: sessionSlice.reducer,
    },
    preloadedState: { session: { token } },
  });
}

export type AppStore = ReturnType<typeof createStore>;
export type RootState = ReturnType<AppStore['getState']>;
export type AppDispatch = AppStore['dispatch'];
