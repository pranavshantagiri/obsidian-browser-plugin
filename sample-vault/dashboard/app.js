import { hours, starter } from "./data.js";

const KEY = "sample-dashboard-tasks";
const tasks = JSON.parse(localStorage.getItem(KEY) ?? "null") ?? starter;
const list = document.querySelector("#tasks");

function render() {
	list.replaceChildren(
		...tasks.map((task) => {
			const item = document.createElement("li");
			const label = document.createElement("label");
			const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: task.done });
			const text = Object.assign(document.createElement("span"), { textContent: task.text, className: task.done ? "done" : "" });
			box.addEventListener("change", () => {
				task.done = box.checked;
				save();
			});
			label.append(box, text);
			item.append(label);
			return item;
		}),
	);
	document.querySelector("#count").textContent = `${tasks.filter((task) => task.done).length} of ${tasks.length} done`;
}

function save() {
	localStorage.setItem(KEY, JSON.stringify(tasks));
	render();
}

document.querySelector("#add").addEventListener("submit", (event) => {
	event.preventDefault();
	const input = document.querySelector("#text");
	if (input.value.trim()) tasks.push({ text: input.value.trim(), done: false });
	input.value = "";
	save();
});

document.querySelector("#date").textContent = new Date().toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" });
document.querySelector("#chart").append(
	...hours.map(({ day, value }, index) => {
		const column = document.createElement("div");
		const bar = document.createElement("i");
		bar.style.height = `${value * 26}px`;
		column.className = index === hours.length - 1 ? "now" : "";
		column.append(bar, day);
		return column;
	}),
);
render();
