package main

// Keep platform message filters independent of native handles so synthetic
// fixtures can cover them on every host.
func sessionMessage(message, reason uintptr) bool {
	switch message {
	case 0x02b1: // WM_WTSSESSION_CHANGE
		switch reason {
		case 2, 4, 6, 7: // console disconnect, remote disconnect, logoff, lock
			return true
		}
	case 0x0218: // WM_POWERBROADCAST
		switch reason {
		case 4, 7, 18: // suspend, resume from suspend, automatic resume
			return true
		}
	}
	return false
}

func sessionSignal(name string, body []any) bool {
	switch name {
	case "org.freedesktop.login1.Session.Lock":
		return len(body) == 0
	case "org.freedesktop.login1.Manager.PrepareForSleep":
		if len(body) != 1 {
			return false
		}
		_, ok := body[0].(bool) // Both suspend and resume are lock boundaries.
		return ok
	case "org.freedesktop.ScreenSaver.ActiveChanged", "org.gnome.ScreenSaver.ActiveChanged", "org.cinnamon.ScreenSaver.ActiveChanged", "org.mate.ScreenSaver.ActiveChanged":
		return len(body) == 1 && body[0] == true
	}
	return false
}
