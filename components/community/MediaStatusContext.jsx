"use client";

import { createContext, useContext } from "react";

const MediaStatusContext = createContext({
  status: null,
  isLoading: false,
  refetch: () => {},
  openUserModeration: null,
  registerHomeResetHandler: null,
  publishCommentInBackground: null,
  getPendingComments: () => [],
  commentFailureAlerts: [],
  dismissCommentFailureAlert: () => {},
});

export function MediaStatusProvider({ value, children }) {
  return (
    <MediaStatusContext.Provider value={value}>
      {children}
    </MediaStatusContext.Provider>
  );
}

export function useMediaStatus() {
  return useContext(MediaStatusContext);
}
