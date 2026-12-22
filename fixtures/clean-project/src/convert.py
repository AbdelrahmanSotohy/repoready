"""Converts a length given on the command line."""
import sys

FACTORS = {"km": (0.621371, "miles"), "m": (3.28084, "feet")}

value, unit = float(sys.argv[1]), sys.argv[2]
factor, target = FACTORS[unit]
print(f"{value * factor:.2f} {target}")
