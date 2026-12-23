import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

/**
 * Holds only the access token. Who the user is, and their role, always comes
 * from the API (see useSession).
 */
const sessionSlice = createSlice({
  name: 'session',
  initialState: { token: null as string | null },
  reducers: {
    signedIn: (state, action: PayloadAction<string>) => {
      state.token = action.payload;
    },
    signedOut: (state) => {
      state.token = null;
    },
  },
  selectors: { selectToken: (state) => state.token },
});

export const { signedIn, signedOut } = sessionSlice.actions;
export const { selectToken } = sessionSlice.selectors;
export default sessionSlice;
