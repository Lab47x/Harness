package main

// nativeLock clears the active native vault even if the webview is frozen.
// No session event ever unlocks it. The user must enter the passphrase again.
func (d *desktop) nativeLock() bool {
	d.mu.RLock()
	defer d.mu.RUnlock()
	if d.user == nil {
		return false
	}
	s := &d.user.vault
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lock()
	return true
}
