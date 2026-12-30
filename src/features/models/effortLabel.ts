const EFFORT_LABELS: Record<string, string> = {
  minimal: "极简",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最大",
  ultra: "极深",
  persistent: "持久",
};

export function effortLabel(value: string) {
  return EFFORT_LABELS[value] ?? value;
}
