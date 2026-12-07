import { Box, Text } from "ink";

import { useTheme } from "../../hooks/useTheme.ts";
import type { TopGenre } from "../../types/stats.types.ts";

type Props = {
  genres: TopGenre[];
};

export default function TopGenresList({ genres }: Props) {
  const { theme } = useTheme();

  if (genres.length === 0) {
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
        Top Genres
      </Text>
      {genres.slice(0, 5).map((item, index) => (
        <Text
          key={`${item.name}-${index}`}
          color={theme.colors.text}
        >
          {index + 1}. {item.name}{" "}
          <Text color={theme.colors.accent}>({item.playCount})</Text>
        </Text>
      ))}
    </Box>
  );
}
