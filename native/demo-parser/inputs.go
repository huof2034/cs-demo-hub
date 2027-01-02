package main

import (
	"context"
	"encoding/binary"
	"fmt"
	d "github.com/markus-wa/demoinfocs-golang/v6/pkg/demoinfocs"
	e "github.com/markus-wa/demoinfocs-golang/v6/pkg/demoinfocs/events"
	"github.com/markus-wa/demoinfocs-golang/v6/pkg/demoinfocs/option"
	"os"
	"sort"
)

const absent int32 = -1 << 31

type inputSample struct{ Tick, Buttons, X, Y int32 }

func inputs(src, dst string) error {
	tracks := map[uint64][]inputSample{}
	legacy := map[uint64][]inputSample{}
	var count int
	err := d.ParseFile(context.Background(), src, func(p *d.Parser) error {
		p.RegisterEventHandler(func(x e.UserCmd) {
			if x.Player == nil || x.Player.SteamID64 == 0 {
				return
			}
			id := x.Player.SteamID64
			b := x.Command.GetBase()
			tick := int32(p.GameState().IngameTick())
			if tick < 0 || count > 12000000 {
				return
			}
			v := inputSample{tick, -1, absent, absent}
			if b != nil {
				if z := b.GetButtonsPb(); z != nil && z.Buttonstate1 != nil {
					v.Buttons = int32(*z.Buttonstate1 & 0x7fffffff)
				}
				if b.Mousedx != nil {
					v.X = *b.Mousedx
				}
				if b.Mousedy != nil {
					v.Y = *b.Mousedy
				}
			}
			tracks[id] = append(tracks[id], v)
			count++
		})
		p.RegisterEventHandler(func(x e.PlayerButtonsStateUpdate) {
			if count != 0 || x.Player == nil || x.Player.SteamID64 == 0 {
				return
			}
			id := x.Player.SteamID64
			if len(legacy[id]) < 1000000 {
				legacy[id] = append(legacy[id], inputSample{int32(p.GameState().IngameTick()), int32(x.ButtonsState & 0x7fffffff), absent, absent})
			}
		})
		return nil
	}, option.UserCmdParsing(option.UserCmdParsingFull))
	if err != nil {
		return err
	}
	if count > 12000000 {
		return fmt.Errorf("input track too large")
	}
	if count == 0 {
		tracks = legacy
	}
	f, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	for id, track := range tracks {
		sort.SliceStable(track, func(i, j int) bool { return track[i].Tick < track[j].Tick })
		n := int32(len(track))
		if count == 0 {
			n = -n
		}
		for _, v := range []any{id, n, track} {
			if err = binary.Write(f, binary.LittleEndian, v); err != nil {
				return err
			}
		}
	}
	return f.Sync()
}
