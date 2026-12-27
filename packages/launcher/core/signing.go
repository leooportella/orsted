package main

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"regexp"
	"slices"
	"strings"
)

var Keys = "release-2026:9885ff947b327b8d3d61baff6b10e043991750664d5e517e8b54de8d2dbbe831 recovery-2026:53b67124bd2c670e383b2bbb6469cd1728e53bd1bff9321fb82a90d120834bee"

const recoveryKey = "recovery-"

var signedForm = regexp.MustCompile(`^\{\n "schema": \d{1,3},\n( "signature": \{"key": "([a-z0-9-]{3,40})", "value": "([A-Za-z0-9+/]{86}==)"\},\n)`)

func publicKey(id string) ed25519.PublicKey {
	for _, k := range strings.Fields(Keys) {
		if name, value, ok := strings.Cut(k, ":"); ok && name == id {
			if b, err := hex.DecodeString(value); err == nil && len(b) == ed25519.PublicKeySize {
				return b
			}
		}
	}
	return nil
}

func verify(data []byte, retired []string) (string, error) {
	bad := errors.New("The release list is not signed by Orsted. It was ignored.")
	m := signedForm.FindSubmatchIndex(data)
	if m == nil {
		return "", bad
	}
	id := string(data[m[4]:m[5]])
	key := publicKey(id)
	signature, err := base64.StdEncoding.DecodeString(string(data[m[6]:m[7]]))
	if key == nil || err != nil || slices.Contains(retired, id) {
		return "", bad
	}
	if !ed25519.Verify(key, append(append([]byte{}, data[:m[2]]...), data[m[3]:]...), signature) {
		return "", bad
	}
	return id, nil
}

func (c *Core) readList(data []byte) (*Manifest, error) {
	id, err := verify(data, c.state.Retired)
	if err != nil {
		return nil, err
	}
	m, err := parseManifest(data, c.Net.Allowed)
	if err != nil {
		return nil, err
	}
	if !strings.HasPrefix(id, recoveryKey) {
		m.Retire = nil
	}
	return m, nil
}
