function roomWalk(state, action) {
  if (action.type === 'clear') return { distance: 0, metres: 0, running: false };
  if (action.type === 'pause') return { ...state, running: false };
  if (action.type === 'play') return { ...state, running: state.distance < state.metres };
  if (!Number.isFinite(action.metres)) return state;
  if (action.type === 'select' && action.metres >= 0) {
    return { distance: 0, metres: Math.max(0, action.metres), running: false };
  }
  if (action.type === 'tick' && state.running && action.metres > 0) {
    const distance = Math.min(state.metres, state.distance + action.metres);
    return { distance, metres: state.metres, running: distance < state.metres };
  }
  return state;
}
