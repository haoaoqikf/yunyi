"""Reproducible fictional course records for classroom-closure acceptance."""
import csv
import sys
from pathlib import Path

from openpyxl import Workbook


def create(folder):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    book = Workbook()
    courses = book.active
    courses.title = "课程"
    courses.append(("course_id", "title", "teacher_id", "class_id", "enrollment", "slot_id", "room_id"))
    for n in range(1, 13):
        courses.append((f"C{n:02}", f"课程 {n:02}", f"T{n:02}", f"G{n:02}", 120 if n == 12 else 32,
                        f"OLD{n:02}", f"R-O{(n-1) % 3 + 1}"))
    # Already-published healthy lessons act as cross-course conflict probes.
    courses.append(("X03", "占用班级", "T90", "G03", 30, "S03", "R-OTHER"))
    courses.append(("X04", "占用教师", "T04", "G90", 30, "S04", "R-OTHER"))
    courses.append(("X05", "占用教室", "T91", "G91", 30, "S05", "R-A"))
    rooms = book.create_sheet("可用教室")
    rooms.append(("room_id", "slot_id", "capacity"))
    for n in range(1, 13):
        choices = ("R-BACK", "R-C11", "R-D11") if n == 11 else ("R-A", "R-B", "R-C")
        for room in choices:
            rooms.append((room, f"S{n:02}", 60))
    for n in (3, 4):
        for room in ("R-A", "R-B", "R-C"):
            rooms.append((room, f"Z{n:02}", 60))
    book.save(folder / "课程与资源.xlsx")
    with (folder / "教师可用.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(("teacher_id", "slot_id"))
        for n in range(1, 13):
            writer.writerow((f"T{n:02}", f"S{n:02}"))
        writer.writerows((("T03", "Z03"), ("T04", "Z04")))
    with (folder / "教室停用.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(("room_id", "event_id"))
        writer.writerows((f"R-O{n}", f"CLOSURE-{n}") for n in range(1, 4))


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    create(folder)
    for name in ("课程与资源.xlsx", "教师可用.csv", "教室停用.csv"):
        print(folder / name)
