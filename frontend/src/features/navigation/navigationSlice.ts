import { createSlice } from '@reduxjs/toolkit';

const navigationSlice = createSlice({
  name: 'navigation',
  initialState: { mobileNavOpen: false },
  reducers: {
    mobileNavOpened: (state) => {
      state.mobileNavOpen = true;
    },
    mobileNavClosed: (state) => {
      state.mobileNavOpen = false;
    },
  },
  selectors: {
    selectMobileNavOpen: (state) => state.mobileNavOpen,
  },
});

export const { mobileNavOpened, mobileNavClosed } = navigationSlice.actions;
export const { selectMobileNavOpen } = navigationSlice.selectors;
export default navigationSlice;
