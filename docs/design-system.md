# Design system

Krikbuzz Live is a real-time cricket intelligence and fan engagement platform. Its line is "The Game. The Moment. The Intelligence." The interface is dark, bold and driven by numbers: a match ball lit like a planet, one lime accent, and wide display type for scores.

## Where things are

| Path                               | What it holds                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| `frontend/src/theme/tokens.ts`     | Every colour, font, radius, shadow, duration and layout size                   |
| `frontend/src/theme/theme.ts`      | The Material UI theme: palette and type scale, built from the tokens           |
| `frontend/src/theme/components.ts` | Overrides that give Material UI components this look                           |
| `frontend/src/components/`         | Building blocks that know nothing about cricket                                |
| `frontend/src/features/`           | Match, prediction, assistant and session components                            |
| `frontend/src/preview/`            | The same screens with fictional matches, for design review in development only |

Components take colours from the theme (`primary.main`, `text.secondary`) or from the tokens. Do not write a colour value in a component.

## Colour

| Token       | Value                  | Use                                                                              |
| ----------- | ---------------------- | -------------------------------------------------------------------------------- |
| `midnight`  | `#101820`              | Page background                                                                  |
| `sunken`    | `#0C1319`              | Inputs                                                                           |
| `surface`   | `#18252B`              | Panels, cards and menus                                                          |
| `raised`    | `#202F35`              | Controls and highlights on a panel                                               |
| `lime`      | `#B7F36B`              | Primary actions, selection, focus and chart columns                              |
| `live`      | `#FF704F`              | Live play, wickets and errors. Always with a word or an icon, never colour alone |
| `text`      | `#F3F5EF`              | Main text                                                                        |
| `textMuted` | `#89999B`              | Secondary text                                                                   |
| `line`      | 10% of the text colour | Hairline rules                                                                   |

`tokens.test.ts` fails if a text colour drops below the WCAG AA contrast ratio on any surface it is used on.

## Type

- **Archivo**, in its wide cut, for headings and scores. The `score` variant uses tabular numerals, so digits do not move when a score changes.
- **Instrument Sans** for everything else.

Both are open source (SIL Open Font License) and served with the application. Theme variants: `display`, `h1`, `h2`, `h3`, `body1`, `body2`, `label` and `score`.

## Layout

- Sections are separated by a rule under their title, not by boxes. A filled panel means that something can be acted on or stands alone, such as a match card or a prediction.
- From 900 px, navigation is a rail on the left. Below that, it is a tab bar at the bottom, plus a drawer that the header opens.
- Controls are at least 44 px high, and every page works from 320 px without scrolling sideways.

## Components

| Component                                     | Use                                                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `MatchHero`                                   | Opens a page with a match, or with an introduction when there is none                                         |
| `MatchCard`                                   | A match in a grid (`variant="card"`) or in a list (`variant="row"`)                                           |
| `ScoreDisplay`, `TeamIdentity`                | A score and a team, in the sizes the hero and the cards need                                                  |
| `LiveIndicator`                               | The only marker for live play. A simulated match that is stopped is marked as paused, without the live colour |
| `ConnectionStatus`                            | Says how new scores reach the page: connecting, connected or reconnecting. Not a marker for live play         |
| `SimulationPanel`                             | Says that a match is simulated. Administrators also get the button that starts and pauses it                  |
| `OutdatedNotice`                              | Stands above data that can no longer be updated                                                               |
| `OverTimeline`, `Commentary`, `RunsPerOver`   | The innings ball by ball, in words and as a chart                                                             |
| `BattingTable`, `BowlingTable`                | Scorecards, built from `PlayerStatRow`                                                                        |
| `PredictionCard`                              | An over that can be predicted: open, being sent, submitted, refused, or for visitors                          |
| `LockedOverStrip`, `PredictionResults`        | The over in play with the user's locked call, and what earlier calls have earned                              |
| `LeaderboardTable`, `OwnStanding`             | The ranking, with the user's own row marked, and the user's place at a glance                                 |
| `AskComposer`, `AnswerCard`                   | A question to the assistant, and an answer with the data behind it                                            |
| `AuthForm`                                    | Log in (`mode="login"`) and sign up (`mode="signup"`)                                                         |
| `Section`, `PageHeader`, `StatCard`           | Page structure and single figures                                                                             |
| `EmptyState`, `ErrorState`, `LoadingSkeleton` | The three states of a view without data                                                                       |

Views that show server data take a `Loadable`: loading, error with a retry, or ready with the data. If updates fail once there is data, the view keeps showing it, marked as outdated, because an old score is more useful than an error. A lost live connection alone is no such failure: the page then asks the API, and only `ConnectionStatus` changes. To connect a screen, pass it the result of a query. The view does not change.

Team crests are drawn from the team's code. Real club logos need a licence.

## Design preview

The application shows only what the API returns: the AI lines and the answers of Ask the Match come from the API, with their pending, unavailable and unverified states shown as such. To review all designs with content, run `npm run dev` and open <http://localhost:5173/preview>. Its teams, players and scores are fictional and a banner says so on every page. Vite leaves the preview out of production builds, and a browser test checks that.

## Artwork

The ball in `frontend/src/assets/` was rendered for this project, as were the logo and the field drawing. The icons are [Lucide](https://lucide.dev) (ISC licence).
