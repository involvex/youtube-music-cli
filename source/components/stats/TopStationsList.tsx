import { Box, Text } from "ink";

import { useTheme } from "../../hooks/useTheme.ts";
import type { TopStationStats } from "../../types/stats.types.ts";

type Props = {
  title: string;
  stations: TopStationStats[];
};

export default function TopStationsList({ title, stations }: Props) {
  const { theme } = useTheme();

  if (stations.length === 0) {
    return null;
  }

  return (
    <Box
      flexDirection="column"
      marginTop={1}
    >
      <Text
        color={theme.colors.dim}
        bold
      >
        {title}
      </Text>
      {stations.slice(0, 5).map((item, index) => {
        const genre = item.station.genre?.trim();
        const label = genre
          ? `${item.station.name} · ${genre}`
          : item.station.name;
        return (
          <Text
            key={`${item.station.id}-${index}`}
            color={theme.colors.text}
          >
            {index + 1}. {label}{" "}
            <Text color={theme.colors.accent}>({item.tuneIns})</Text>
          </Text>
        );
      })}
    </Box>
  );
}
