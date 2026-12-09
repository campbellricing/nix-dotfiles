local vars = require("variables")
local fn = require("hyprland.functions")

-- Launcher
hl.bind(
	vars.kbLauncher,
	hl.dsp.global("caelestia:launcher")
	-- , { release = true }
)

-- Misc
hl.bind(vars.kbSession, hl.dsp.global("caelestia:session"))
hl.bind(vars.kbShowSidebar, hl.dsp.global("caelestia:sidebar"))
hl.bind(vars.kbClearNotifs, hl.dsp.global("caelestia:clearNotifs"), { locked = true })
hl.bind(vars.kbShowPanels, hl.dsp.global("caelestia:dashboard"))

-- Restore lock
hl.bind(vars.kbRestoreLock, function()
	hl.dispatch(hl.dsp.exec_cmd("caelestia shell -d"))
	hl.dispatch(hl.dsp.global("caelestia:lock"))
end)

-- Brightness
hl.bind(vars.kbBrightnessUp, hl.dsp.global("caelestia:brightnessUp"), { locked = true })
hl.bind(vars.kbBrightnessDown, hl.dsp.global("caelestia:brightnessDown"), { locked = true })

-- Media
hl.bind(vars.kbMediaToggle, hl.dsp.global("caelestia:mediaToggle"), { locked = true })
hl.bind(vars.kbMediaPlayKey, hl.dsp.global("caelestia:mediaToggle"), { locked = true })
hl.bind(vars.kbMediaPauseKey, hl.dsp.global("caelestia:mediaToggle"), { locked = true })
hl.bind(vars.kbMediaNext, hl.dsp.global("caelestia:mediaNext"), { locked = true })
hl.bind(vars.kbMediaNextKey, hl.dsp.global("caelestia:mediaNext"), { locked = true })
hl.bind(vars.kbMediaPrev, hl.dsp.global("caelestia:mediaPrev"), { locked = true })
hl.bind(vars.kbMediaPrevKey, hl.dsp.global("caelestia:mediaPrev"), { locked = true })
hl.bind(vars.kbMediaStopKey, hl.dsp.global("caelestia:mediaStop"), { locked = true })

-- Kill/restart
-- hl.bind(vars.kbShellKill, hl.dsp.exec_cmd("qs -c caelestia kill"), { release = true })
hl.bind(vars.kbShellRestart, hl.dsp.exec_cmd("bash ~/.config/hypr/hyprland/restart-shell.sh"), { release = true })

for i = 1, 10 do
	local key = i % 10 -- 10 maps to key 0
	hl.bind(vars.kbGoToWs .. " + " .. key, fn.wsaction("focus", "", i))
	hl.bind(vars.kbMoveWinToWs .. " + " .. key, fn.wsaction("move", "", i))
	-- hl.bind(vars.kbGoToWsGroup .. " + " .. key, fn.wsaction("focus", "group", i))
	-- hl.bind(vars.kbMoveWinToWsGroup .. " + " .. key, fn.wsaction("move", "group", i))
end

-- Go to workspace -1/+1
hl.bind(vars.kbPrevWs, hl.dsp.focus({ workspace = "-1" }), { repeating = true })
hl.bind(vars.kbNextWs, hl.dsp.focus({ workspace = "+1" }), { repeating = true })
-- hl.bind("SUPER + mouse_down", hl.dsp.focus({ workspace = "-1" }))
-- hl.bind("SUPER + mouse_up", hl.dsp.focus({ workspace = "+1" }))
-- hl.bind("SUPER + Page_Up", hl.dsp.focus({ workspace = "-1" }), { repeating = true })
-- hl.bind("SUPER + Page_down", hl.dsp.focus({ workspace = "+1" }), { repeating = true })

-- Go to workspace group -1/+1
-- hl.bind("CTRL + SUPER + mouse_down", hl.dsp.focus({ workspace = "-10" }))
-- hl.bind("CTRL + SUPER + mouse_up", hl.dsp.focus({ workspace = "+10" }))

-- Move window to workspace -1/+1
-- hl.bind("SUPER + ALT + Page_Up", hl.dsp.window.move({ workspace = "-1" }), { repeating = true })
-- hl.bind("SUPER + ALT + Page_Down", hl.dsp.window.move({ workspace = "+1" }), { repeating = true })
-- hl.bind("SUPER + ALT + mouse_down", hl.dsp.window.move({ workspace = "-1" }))
-- hl.bind("SUPER + ALT + mouse_up", hl.dsp.window.move({ workspace = "+1" }))
-- hl.bind("CTRL + SUPER + SHIFT + right", hl.dsp.window.move({ workspace = "+1" }), { repeating = true })
-- hl.bind("CTRL + SUPER + SHIFT + left", hl.dsp.window.move({ workspace = "-1" }), { repeating = true })

-- Move window to/from special workspace
-- hl.bind("CTRL + SUPER + SHIFT + up", hl.dsp.window.move({ workspace = "special:special" }))
-- hl.bind("CTRL + SUPER + SHIFT + down", hl.dsp.window.move({ workspace = "e+0" }))
-- hl.bind("SUPER + ALT + S", hl.dsp.window.move({ workspace = "special:special" }))

-- Window groups
hl.bind(vars.kbWindowGroupCycleNext, hl.dsp.window.cycle_next(), { repeating = true })
hl.bind(vars.kbWindowGroupCyclePrev, hl.dsp.window.cycle_next({ next = false }), { repeating = true })
-- hl.bind("CTRL + ALT + Tab", hl.dsp.group.next(), { repeating = true })
-- hl.bind("CTRL + SHIFT + ALT + Tab", hl.dsp.group.prev(), { repeating = true })
-- hl.bind(vars.kbToggleGroup, hl.dsp.group.toggle())
-- hl.bind(vars.kbUngroup, hl.dsp.window.move({ out_of_group = true }))
-- hl.bind("SUPER + SHIFT + Comma", hl.dsp.group.lock_active())

-- Window actions
hl.bind(vars.kbFocusLeft, hl.dsp.focus({ direction = "left" }))
hl.bind(vars.kbFocusDown, hl.dsp.focus({ direction = "down" }))
hl.bind(vars.kbFocusUp, hl.dsp.focus({ direction = "up" }))
hl.bind(vars.kbFocusRight, hl.dsp.focus({ direction = "right" }))

hl.bind(vars.kbMoveWinLeft, hl.dsp.window.move({ direction = "left" }))
hl.bind(vars.kbMoveWinDown, hl.dsp.window.move({ direction = "down" }))
hl.bind(vars.kbMoveWinUp, hl.dsp.window.move({ direction = "up" }))
hl.bind(vars.kbMoveWinRight, hl.dsp.window.move({ direction = "right" }))

hl.bind(vars.kbFocusLeftArrow, hl.dsp.focus({ direction = "left" }))
hl.bind(vars.kbFocusRightArrow, hl.dsp.focus({ direction = "right" }))
hl.bind(vars.kbFocusUpArrow, hl.dsp.focus({ direction = "up" }))
hl.bind(vars.kbFocusDownArrow, hl.dsp.focus({ direction = "down" }))

hl.bind(vars.kbMoveWinLeftArrow, hl.dsp.window.move({ direction = "left" }))
hl.bind(vars.kbMoveWinRightArrow, hl.dsp.window.move({ direction = "right" }))
hl.bind(vars.kbMoveWinUpArrow, hl.dsp.window.move({ direction = "up" }))
hl.bind(vars.kbMoveWinDownArrow, hl.dsp.window.move({ direction = "down" }))

-- Vim-style arrow emulation: forward a plain arrow keypress to the focused app.
-- Apps with their own native Alt+HJKL bindings (e.g. herdr) get the raw keypress instead.
local function arrow_emulation(key)
	return function()
		local win = hl.get_active_window()
		if win and win.class == "herdr-app" then
			hl.dispatch(hl.dsp.pass({ window = win }))
		else
			hl.dispatch(hl.dsp.send_shortcut({ mods = "", key = key }))
		end
	end
end

hl.bind(vars.kbArrowLeft, arrow_emulation("left"), { repeating = true })
hl.bind(vars.kbArrowDown, arrow_emulation("down"), { repeating = true })
hl.bind(vars.kbArrowUp, arrow_emulation("up"), { repeating = true })
hl.bind(vars.kbArrowRight, arrow_emulation("right"), { repeating = true })

hl.bind(vars.kbShrinkWinX, fn.resize_active_window(-8, 0), { repeating = true })
hl.bind(vars.kbGrowWinX, fn.resize_active_window(8, 0), { repeating = true })

hl.bind(vars.kbShrinkWinY, fn.resize_active_window(0, -8), { repeating = true })
hl.bind(vars.kbGrowWinY, fn.resize_active_window(0, 8), { repeating = true })

hl.bind(vars.kbShrinkWinXArrow, fn.resize_active_window(-8, 0), { repeating = true })
hl.bind(vars.kbGrowWinXArrow, fn.resize_active_window(8, 0), { repeating = true })
hl.bind(vars.kbShrinkWinYArrow, fn.resize_active_window(0, -8), { repeating = true })
hl.bind(vars.kbGrowWinYArrow, fn.resize_active_window(0, 8), { repeating = true })

hl.bind(vars.kbDragWindowMouse, hl.dsp.window.drag(), { mouse = true })
hl.bind(vars.kbResizeWindowMouse, hl.dsp.window.resize(), { mouse = true })
hl.bind(vars.kbMoveWindow, hl.dsp.window.drag(), { mouse = true })
hl.bind(vars.kbResizeWindow, hl.dsp.window.resize(), { mouse = true })
hl.bind(vars.kbCenterWindow, hl.dsp.window.center())
-- hl.bind("CTRL + SUPER + ALT + Backslash", hl.dsp.window.resize(fn.resize_by_screen(55, 70)))
-- hl.bind("CTRL + SUPER + ALT + Backslash", hl.dsp.window.center())
-- hl.bind(vars.kbWindowPip, function()
-- 	local a = hl.get_active_window()
-- 	if a then
-- 		local pip = fn.move_actions(a) or {}
-- 		if not a.floating then
-- 			table.insert(pip, 1, hl.dsp.window.float())
-- 		end
-- 		table.insert(pip, hl.dsp.window.pin({ action = "on", window = "address:" .. a.address }))
--
-- 		for _, x in ipairs(pip) do
-- 			hl.dispatch(x)
-- 		end
-- 	end
-- end)
-- hl.bind(vars.kbPinWindow, hl.dsp.window.pin())
hl.bind(vars.kbWindowFullscreen, hl.dsp.window.fullscreen({ mode = "fullscreen" }))
hl.bind(vars.kbWindowBorderedFullscreen, hl.dsp.window.fullscreen({ mode = "maximized" }))
hl.bind(vars.kbToggleWindowFloating, hl.dsp.window.float())
hl.bind(vars.kbCloseWindow, hl.dsp.window.close())
hl.bind(vars.kbToggleSplit, hl.dsp.layout("togglesplit"))

-- Special workspace toggles
-- hl.bind(vars.kbSpecialWs, hl.dsp.exec_cmd("caelestia toggle specialws"))
hl.bind(vars.kbSystemMonitorWs, hl.dsp.exec_cmd("caelestia toggle sysmon"))
-- hl.bind(vars.kbMusicWs, hl.dsp.exec_cmd("caelestia toggle music"))
-- hl.bind(vars.kbCommunicationWs, hl.dsp.exec_cmd("caelestia toggle communication"))
-- hl.bind(vars.kbTodoWs, hl.dsp.exec_cmd("caelestia toggle todo"))

-- Apps
hl.bind(vars.kbTerminal, hl.dsp.exec_cmd(vars.terminal))
hl.bind(vars.kbBrowser, hl.dsp.exec_cmd(vars.browser))
-- hl.bind(vars.kbEditor, hl.dsp.exec_cmd(vars.editor))
hl.bind(vars.kbFileExplorer, hl.dsp.exec_cmd(vars.fileExplorer))
hl.bind(vars.kbYazi, hl.dsp.exec_cmd("foot --app-id yazi -e yazi"))
hl.bind(vars.kbNotes, hl.dsp.exec_cmd("foot --app-id tuxedo -D /home/campbells/Workspaces/notes -e tuxedo"))
hl.bind(vars.kbHerdr, hl.dsp.exec_cmd("env VK_ICD_FILENAMES=/run/opengl-driver/share/vulkan/icd.d/lvp_icd.x86_64.json ~/.local/bin/herdr-app"))
-- hl.bind("CTRL + ALT + V", hl.dsp.exec_cmd(vars.audioSettings))

-- Utilities
-- hl.bind("SUPER + PRINT", hl.dsp.exec_cmd("caelestia screenshot"), { locked = true })
hl.bind(vars.kbScreenshotFreeze, hl.dsp.global("caelestia:screenshotFreeze"))
-- hl.bind("ALT + SHIFT + W", hl.dsp.global("caelestia:screenshot"))
-- caelestia's own record command hardcodes gpu-screen-recorder, which needs
-- NVENC and doesn't work on this machine's nouveau driver, so bind wf-recorder
-- directly instead (see hypr/hyprland/wf-record-toggle.sh).
hl.bind(vars.kbRecordToggle, hl.dsp.exec_cmd("$HOME/.config/hypr/hyprland/wf-record-toggle.sh"))
-- hl.bind("SUPER + SHIFT + C", hl.dsp.exec_cmd("hyprpicker -a"))
hl.bind(vars.kbColourPicker, hl.dsp.exec_cmd("pidof hyprpicker || hyprpicker -a -l"))

-- Volume
hl.bind(vars.kbMicMute, hl.dsp.exec_cmd("wpctl set-mute @DEFAULT_AUDIO_SOURCE@ toggle"), { locked = true })
hl.bind(vars.kbVolumeMute, hl.dsp.exec_cmd("wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle"), { locked = true })
hl.bind(vars.kbVolumeMuteAlt, hl.dsp.exec_cmd("wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle"), { locked = true })
hl.bind(
	vars.kbVolumeUp,
	hl.dsp.exec_cmd(
		"wpctl set-mute @DEFAULT_AUDIO_SINK@ 0; wpctl set-volume -l "
			.. (vars.volumeMax / 100)
			.. " @DEFAULT_AUDIO_SINK@ "
			.. vars.volumeStep
			.. "%+"
	),
	{ locked = true, repeating = true }
)
hl.bind(
	vars.kbVolumeDown,
	hl.dsp.exec_cmd(
		"wpctl set-mute @DEFAULT_AUDIO_SINK@ 0; wpctl set-volume @DEFAULT_AUDIO_SINK@ " .. vars.volumeStep .. "%-"
	),
	{ locked = true, repeating = true }
)

-- Clipboard and emoji picker
hl.bind(vars.kbClipboard, hl.dsp.exec_cmd("pkill fuzzel || caelestia clipboard"))
hl.bind(vars.kbEmojiPicker, hl.dsp.exec_cmd("pkill fuzzel || caelestia emoji -p"))
-- hl.bind("SUPER + ALT + V", hl.dsp.exec_cmd("pkill fuzzel || caelestia clipboard -d"))
-- hl.bind(
-- 	"CTRL + SHIFT + ALT + V",
-- 	hl.dsp.exec_cmd('sleep 0.5s && ydotool type -d 1 "$(cliphist list | head -1 | cliphist decode)"'),
-- 	{ locked = true }
-- )

-- Testing
hl.bind(
	vars.kbTestNotif,
	hl.dsp.exec_cmd(
		"notify-send -u low -i dialog-information-symbolic 'Test notification' "
			.. [["Here's a really long message to test truncation and wrapping\nYou can middle click or flick this notification to dismiss it!"]]
			.. " -a 'Shell' -A 'Test1=I got it!' -A 'Test2=Another action'"
	)
)
