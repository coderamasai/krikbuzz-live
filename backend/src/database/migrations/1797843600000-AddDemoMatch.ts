import type { MigrationInterface, QueryRunner } from 'typeorm';

type Role = 'batter' | 'wicket_keeper' | 'all_rounder' | 'bowler';

/** Both teams and every player are invented. Listed in batting order. */
const TEAMS: { name: string; code: string; players: [name: string, role: Role][] }[] = [
  {
    name: 'Coromandel Comets',
    code: 'CMC',
    players: [
      ['Ishaan Velluri', 'batter'],
      ['Tobias Renn', 'batter'],
      ['Kavin Aralar', 'batter'],
      ['Marcus Oduya', 'batter'],
      ['Nikhil Sorabjee', 'wicket_keeper'],
      ['Ruan Thessel', 'all_rounder'],
      ['Devan Kurichi', 'all_rounder'],
      ['Elias Varnham', 'all_rounder'],
      ['Arjan Pellow', 'bowler'],
      ['Samir Quillon', 'bowler'],
      ['Joss Ambrey', 'bowler'],
    ],
  },
  {
    name: 'Lakeside Lanterns',
    code: 'LSL',
    players: [
      ['Callum Ferrow', 'batter'],
      ['Vihaan Tresk', 'batter'],
      ['Oren Maddick', 'batter'],
      ['Pranav Ilanko', 'wicket_keeper'],
      ['Dario Wexcombe', 'batter'],
      ['Tariq Belloway', 'all_rounder'],
      ['Hamish Orrin', 'all_rounder'],
      ['Yash Chandavar', 'all_rounder'],
      ['Leon Strickett', 'bowler'],
      ['Aarush Penhale', 'bowler'],
      ['Mikko Savarin', 'bowler'],
    ],
  },
];

/** The match with the ID `demo`, ready for the simulator but not started. */
export class AddDemoMatch1797843600000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    for (const { name, code, players } of TEAMS) {
      await queryRunner.query(`INSERT INTO teams (name, code) VALUES ($1, $2)`, [name, code]);
      for (const [index, [playerName, role]] of players.entries()) {
        await queryRunner.query(
          `INSERT INTO players (team_id, name, role, batting_position)
           SELECT id, $2, $3::player_role, $4 FROM teams WHERE code = $1`,
          [code, playerName, role, index + 1],
        );
      }
    }
    await queryRunner.query(
      `INSERT INTO matches
         (id, format, overs_per_innings, competition, venue, home_team_id, away_team_id)
       SELECT 'demo', 't20', 20, 'Simulated match', 'Lantern Park', home.id, away.id
       FROM teams home, teams away
       WHERE home.code = $1 AND away.code = $2`,
      TEAMS.map((team) => team.code),
    );
    await queryRunner.query(`INSERT INTO match_simulations (match_id) VALUES ('demo')`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const codes = TEAMS.map((team) => team.code);
    // Takes the innings, the balls and the simulator state with it.
    await queryRunner.query(`DELETE FROM matches WHERE id = 'demo'`);
    await queryRunner.query(
      `DELETE FROM players USING teams WHERE teams.id = team_id AND teams.code = ANY($1)`,
      [codes],
    );
    await queryRunner.query(`DELETE FROM teams WHERE code = ANY($1)`, [codes]);
  }
}
