// 视图与外壳之间的桥：避免模块循环依赖
export const ctx = {
  rerender: () => {},
  navigate: (hash) => { location.hash = hash; },
  openHelp: () => {},
  refreshBadges: () => {},
};
