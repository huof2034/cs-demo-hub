package main

import (
	"context"
	"encoding/json"
	"fmt"
	d "github.com/markus-wa/demoinfocs-golang/v6/pkg/demoinfocs"
	c "github.com/markus-wa/demoinfocs-golang/v6/pkg/demoinfocs/common"
	e "github.com/markus-wa/demoinfocs-golang/v6/pkg/demoinfocs/events"
	m "github.com/markus-wa/demoinfocs-golang/v6/pkg/demoinfocs/msg"
	"math"
	"os"
	"strconv"
	"strings"
)

type row map[string]any

// Keep the presence bit only. CS2 decodes the in-demo string, including newer formats.

func id(p *c.Player) string {
	if p == nil {
		return ""
	}
	if p.SteamID64 == 0 {
		return "slot-" + strconv.Itoa(p.EntityID)
	}
	return strconv.FormatUint(p.SteamID64, 10)
}
func main() {
	if len(os.Args) == 3 && os.Args[1] == "--fx" {
		if err := processFX(os.Args[2]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) == 4 && os.Args[1] == "--inputs" {
		if err := inputs(os.Args[2], os.Args[3]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) != 2 {
		os.Exit(2)
	}
	out := row{"version": 2, "pov": false}
	players := map[string]row{}
	rounds := []row{}
	events := []row{}
	tracks := map[string][][]int{}
	err := d.ParseFile(context.Background(), os.Args[1], func(p *d.Parser) error {
		gs := p.GameState()
		tick := gs.IngameTick
		var current row
		p.RegisterNetMessageHandler(func(h *m.CDemoFileHeader) { out["map"] = h.GetMapName(); out["build"] = h.GetBuildNum() })
		p.RegisterEventHandler(func(e e.POVRecordingPlayerDetected) { out["pov"] = true; out["slot"] = e.PlayerSlot + 1 })
		p.RegisterEventHandler(func(_ e.RoundStart) { current = nil })
		p.RegisterEventHandler(func(_ e.RoundFreezetimeEnd) {
			if gs.IsWarmupPeriod() {
				return
			}
			n := gs.TotalRoundsPlayed() + 1
			t, ct := gs.TeamTerrorists(), gs.TeamCounterTerrorists()
			current = row{"number": n, "from": tick(), "t": t.Score(), "ct": ct.Score(), "teamT": t.ClanName(), "teamCT": ct.ClanName()}
			for len(rounds) > 0 && rounds[len(rounds)-1]["number"].(int) >= n {
				rounds = rounds[:len(rounds)-1]
			}
			rounds = append(rounds, current)
		})
		p.RegisterEventHandler(func(x e.RoundEnd) {
			if current != nil {
				current["winner"] = x.Winner
				current["to"] = tick()
			}
		})
		event := func(kind string, pl *c.Player, data row) {
			if current == nil || gs.IsWarmupPeriod() {
				return
			}
			data["kind"] = kind
			data["tick"] = tick()
			data["id"] = id(pl)
			if pl != nil {
				data["team"] = pl.Team
				data["slot"] = pl.EntityID
			}
			events = append(events, data)
		}
		p.RegisterEventHandler(func(k e.Kill) {
			if k.Victim == nil {
				return
			}
			r := row{"victim": id(k.Victim), "victimTeam": k.Victim.Team, "assist": id(k.Assister), "hs": k.IsHeadshot, "smoke": k.ThroughSmoke, "wall": k.IsWallBang(), "blind": k.AttackerBlind, "scope": k.NoScope}
			if k.Killer != nil {
				r["hp"] = k.Killer.Health()
			}
			if k.Weapon != nil {
				r["weapon"] = k.Weapon.String()
			}
			event("kill", k.Killer, r)
		})
		p.RegisterEventHandler(func(x e.PlayerHurt) {
			event("hurt", x.Attacker, row{"damage": x.HealthDamageTaken, "victim": id(x.Player)})
		})
		p.RegisterEventHandler(func(x e.BombPlanted) { event("plant", x.Player, row{}) })
		p.RegisterEventHandler(func(x e.BombDefused) { event("defuse", x.Player, row{}) })
		p.RegisterEventHandler(func(x e.GrenadeProjectileThrow) {
			if x.Projectile != nil && x.Projectile.WeaponInstance != nil {
				event("throw", x.Projectile.Thrower, row{"weapon": x.Projectile.WeaponInstance.String()})
			}
		})
		last := -1
		p.RegisterEventHandler(func(_ e.FrameDone) {
			now := tick()
			if now < last+16 || current == nil {
				return
			}
			last = now
			for _, q := range gs.Participants().Playing() {
				key := id(q)
				if !q.IsAlive() {
					continue
				}
				if players[key] == nil {
					players[key] = row{"id": key, "name": q.Name, "slot": q.EntityID, "team": q.Team, "hasCrosshair": false}
				}
				if players[key]["hasCrosshair"] != true && q.Entity != nil && strings.TrimSpace(q.CrosshairCode()) != "" {
					players[key]["hasCrosshair"] = true
				}
				v := q.Position()
				tracks[key] = append(tracks[key], []int{now, int(math.Round(v.X)), int(math.Round(v.Y)), int(math.Round(v.Z)), int(q.ViewDirectionX()), int(q.ViewDirectionY()), q.Health(), q.Armor(), int(q.Team), q.EntityID})
			}
			out["rate"] = p.TickRate()
			out["end"] = now
		})
		return nil
	})
	if err != nil || len(rounds) == 0 || len(players) == 0 {
		fmt.Fprintln(os.Stderr, "Demo 解析失败或没有正式回合", err)
		os.Exit(1)
	}
	out["rounds"] = rounds
	out["players"] = players
	out["events"] = events
	out["tracks"] = tracks
	if json.NewEncoder(os.Stdout).Encode(out) != nil {
		os.Exit(1)
	}
}
