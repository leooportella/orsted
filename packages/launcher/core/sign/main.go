package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"regexp"
	"strings"
)

var (
	idForm = regexp.MustCompile(`^(release|recovery|test)-[a-z0-9-]{1,30}$`)
	head   = regexp.MustCompile(`^\{\n "schema": \d{1,3},\n`)
	old    = regexp.MustCompile(`^(\{\n "schema": \d{1,3},\n) "signature": \{[^\n]*\},\n`)
)

func stop(s string) {
	fmt.Fprintln(os.Stderr, s)
	os.Exit(1)
}

func main() {
	if len(os.Args) == 4 && os.Args[1] == "new" && idForm.MatchString(os.Args[2]) {
		public, private, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			stop(err.Error())
		}
		f, err := os.OpenFile(os.Args[3], os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			stop(err.Error())
		}
		fmt.Fprint(f, base64.StdEncoding.EncodeToString(private.Seed()))
		f.Close()
		fmt.Printf("%s:%s\n", os.Args[2], hex.EncodeToString(public))
		return
	}
	if len(os.Args) != 3 || os.Args[1] != "sign" || !idForm.MatchString(os.Args[2]) {
		stop("usage: sign new <key id> <private key file>\n       ORSTED_SIGNING_KEY=... sign sign <key id> < list > signed list")
	}
	seed, err := base64.StdEncoding.DecodeString(strings.TrimSpace(os.Getenv("ORSTED_SIGNING_KEY")))
	if err != nil || len(seed) != ed25519.SeedSize {
		stop("ORSTED_SIGNING_KEY is missing or not valid")
	}
	key := ed25519.NewKeyFromSeed(seed)
	if want := os.Getenv("ORSTED_PUBLIC_KEYS"); want != "" && !strings.Contains(" "+want+" ", " "+os.Args[2]+":"+hex.EncodeToString(key.Public().(ed25519.PublicKey))+" ") {
		stop("ORSTED_SIGNING_KEY does not belong to " + os.Args[2])
	}
	data, err := io.ReadAll(os.Stdin)
	if err != nil {
		stop(err.Error())
	}
	data = old.ReplaceAll(data, []byte("$1"))
	at := head.FindIndex(data)
	if at == nil {
		stop("the list does not start with its schema")
	}
	line := fmt.Sprintf(" \"signature\": {\"key\": \"%s\", \"value\": \"%s\"},\n", os.Args[2], base64.StdEncoding.EncodeToString(ed25519.Sign(key, data)))
	os.Stdout.Write(append(append(append([]byte{}, data[:at[1]]...), line...), data[at[1]:]...))
}
