"""Controllo indipendente dei byte/hash delle fixture; non verifica firme o dominio."""
import hashlib
import json
from pathlib import Path


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode("ascii")


def message(prefix, value):
    return prefix.encode("ascii") + b"\n" + canonical(value)


def digest(prefix, value):
    return hashlib.sha256(message(prefix, value)).hexdigest()


def depth(value):
    if isinstance(value, dict):
        return 1 + max((depth(v) for v in value.values()), default=0)
    if isinstance(value, list):
        return 1 + max((depth(v) for v in value), default=0)
    return 0


fixture = json.loads(Path(__file__).with_name("vettori_blocchi.json").read_text(encoding="utf-8"))
assert digest("IOTBT/GENESIS-ID/V1", fixture["genesis"]) == fixture["genesis_hash"]
assert canonical(fixture["genesis"]).decode() == fixture["canonical_genesis"]
assert message("IOTBT/GENESIS-ID/V1", fixture["genesis"]).hex() == fixture["genesis_id_input_hex"]
previous = fixture["genesis_hash"]
assert len(fixture["blocks"]) == 4
for height, vector in enumerate(fixture["blocks"], 1):
    block = vector["block"]
    body = block["body"]
    assert body["height"] == height and body["previous_block_hash"] == previous
    assert canonical(body).decode() == vector["canonical_body"]
    assert message("IOTBT/BLOCK-ID/V1", body).hex() == vector["id_input_hex"]
    assert digest("IOTBT/BLOCK-ID/V1", body) == block["block_hash"]
    unsigned = {"body": body, "block_hash": block["block_hash"]}
    assert message("IOTBT/PROPOSAL-SIGN/V1", unsigned).hex() == vector["proposal_signing_bytes_hex"]
    assert body["config_version"] == (0 if height <= 3 else 1)
    assert body["proposer_key_id"] == ("V4-K1" if height <= 3 else "V4-K2")
    envelope = {"block": block, "certificate": vector["certificate"]}
    assert depth(envelope) <= 10
    assert len(canonical(block)) <= 256 * 1024 and len(canonical(envelope)) <= 512 * 1024
    print(f"H={height}: block={len(canonical(block))} B, envelope={len(canonical(envelope))} B, depth={depth(envelope)}")
    previous = block["block_hash"]
print("OK Python: byte canonici, hash, collegamenti, configurazioni e limiti. Firme e dominio esclusi.")
