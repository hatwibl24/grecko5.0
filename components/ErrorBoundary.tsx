import React from 'react';

interface ErrorBoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

/** Shows `fallback` if anything inside crashes, instead of taking the whole page down. */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    console.error('[Grecko] Part of the page crashed:', error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
