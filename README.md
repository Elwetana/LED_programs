# LED_programs
Small programs for ws281x LEDs controlled from Raspberry Pi

The original idea was to write this all in Python, with multiple possible sources and outputs. In the end,
however, it turns out that Raspberry Pi (3B+ in my case) is not powerful enough. I was never able to achieve
more than ~8 fps. So in the end I rewrote the source algorithms in plain C, you can find the imlemenations 
in the repository https://github.com/Elwetana/LED_controller. The maximum framerate of the C implementation is 
about 100 fps, so the difference is the cost of Python's user-friendliness.

The [HTTP server](http_server.py) serves the controls in `http/` and communicates with LED_controller over
ZeroMQ. Its source adapters, [Animal Talk](animal_talk.py) and [LED Painter](tree_painter.py), also live in
the project root.

The original standalone Python tools are in [`legacy/`](legacy/). Run
`python legacy/led_sky_and_fire.py` from the project root to use the prototype. It can display results
on a simulated LED strip or a graph, or write them to a file for comparison with the C implementation.
