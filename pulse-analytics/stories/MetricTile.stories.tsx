import type { Meta, StoryObj } from "@storybook/react";
import MetricTile from "../components/MetricTile";
import LiveFeed from "../components/LiveFeed";
import PricingCard from "../components/PricingCard";

const meta: Meta<typeof MetricTile> = {
  title: "Pulse/MetricTile",
  component: MetricTile,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div style={{ width: 560, background: "#0b0f1a", padding: 16, borderRadius: 16 }}>
        <Story />
      </div>
    ),
  ],
};

export default meta;

export const SparklineAccent: StoryObj<typeof MetricTile> = {
  args: { variant: "sparkline", title: "Events per second", eyebrow: "Stream", seed: 11 },
};

export const SparklineMint: StoryObj<typeof MetricTile> = {
  args: {
    variant: "sparkline",
    title: "Median latency",
    eyebrow: "Pipeline",
    seed: 53,
    color: "#06d6a0",
    formatValue: (v: number) => `${v.toFixed(1)} events/s`,
  },
};

export const Heatmap: StoryObj<typeof MetricTile> = {
  args: { variant: "heatmap", title: "Activity · hour × region", eyebrow: "Density", seed: 3 },
};

export const Funnel: StoryObj<typeof MetricTile> = {
  args: {
    variant: "funnel",
    title: "Growth funnel",
    eyebrow: "Activation",
    stages: [
      { label: "Sessions", value: 124000 },
      { label: "Signups", value: 18600 },
      { label: "Activated", value: 9300 },
      { label: "Paid", value: 2790 },
    ],
  },
};

export const CounterCompact: StoryObj<typeof MetricTile> = {
  args: { variant: "counter", title: "Events today", eyebrow: "Volume", target: 1284000, format: "compact" },
};

export const CounterPercent: StoryObj<typeof MetricTile> = {
  args: { variant: "counter", title: "Uptime, 30 days", eyebrow: "Reliability", target: 99.99, format: "percent" },
};

export const LiveFeedStory: StoryObj<typeof LiveFeed> = {
  render: () => (
    <div style={{ width: 320, height: 520 }}>
      <LiveFeed className="h-full border border-white/10 rounded-2xl" />
    </div>
  ),
};

LiveFeedStory.storyName = "LiveFeed panel";

export const PricingCardStory: StoryObj<typeof PricingCard> = {
  render: () => (
    <div style={{ width: 360 }}>
      <PricingCard
        seed={9}
        tier={{
          name: "Growth",
          price: "$49",
          period: "/ month",
          blurb: "For teams shipping to real users daily.",
          features: ["10M events / month", "Funnels, cohorts & retention", "Slack alerts"],
          cta: "Start 14-day trial",
          highlighted: true,
        }}
      />
    </div>
  ),
};

PricingCardStory.storyName = "PricingCard highlighted";
