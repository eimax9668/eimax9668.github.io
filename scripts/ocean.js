        (() => {
            const canvas = document.getElementById('ascii-ocean-canvas');
            const context = canvas.getContext('2d');
            const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
            const bubbles = [
                { x: 0.12, y: 0.87, size: 11, speed: 0.000021, phase: 0.2 },
                { x: 0.27, y: 0.69, size: 8, speed: 0.000027, phase: 1.9 },
                { x: 0.44, y: 0.92, size: 10, speed: 0.000018, phase: 4.1 },
                { x: 0.66, y: 0.75, size: 7, speed: 0.000024, phase: 2.7 },
                { x: 0.82, y: 0.88, size: 10, speed: 0.00002, phase: 5.4 }
            ];
            const fish = Array.from({ length: 5 }, () => ({
                phase: Math.random() * 2,
                speed: 0.00003 + Math.random() * 0.00003,
                level: 0.3 + Math.random() * 0.55,
                scale: 1 + Math.random() * 0.01,
                bobAmplitude: 0.015 + Math.random() * 0.03,
                bobSpeed: 0.0008 + Math.random() * 0.0012,
                bobPhase: Math.random() * Math.PI * 2,
                sway: 0.5 + Math.random() * 1.5,
                swayPhase: Math.random() * Math.PI * 2
            }));
            const leaves = [
                { x: 0.09, level: 0, size: 12 },
                { x: 0.31, level: 1, size: 10 },
                { x: 0.54, level: 0, size: 13 },
                { x: 0.76, level: 1, size: 11 },
                { x: 0.91, level: 0, size: 10 }
            ];
            const clickEffects = [];
            let animationFrame;
            let lastFrame = 0;

            function draw(timestamp = 0) {
                const bounds = canvas.getBoundingClientRect();
                const pixelRatio = window.devicePixelRatio || 1;
                const fontSize = 10;

                canvas.width = Math.floor(bounds.width * pixelRatio);
                canvas.height = Math.floor(bounds.height * pixelRatio);
                context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
                context.clearRect(0, 0, bounds.width, bounds.height);
                const isDarkTheme = document.documentElement.dataset.theme === 'dark';
                const color = isDarkTheme ? '#2872d2' : '#248FC9';
                const elapsed = reducedMotion.matches ? 9000 : timestamp;

                context.font = `bold ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
                context.textBaseline = 'middle';
                context.fillStyle = color;

                bubbles.forEach((bubble) => {
                    const travel = (elapsed * bubble.speed + bubble.phase) % 1;
                    const x = bounds.width * (bubble.x + Math.sin(travel * Math.PI * 2) * 0.015);
                    const y = bounds.height * (1 - travel);
                    context.globalAlpha = 0.45 + (1 - travel) * 0.3;
                    context.font = `${bubble.size}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
                    context.fillText(travel > 0.72 ? '.' : 'o', x, y);
                });

                fish.forEach((swimmer) => {
                    const cycle = (elapsed * swimmer.speed + swimmer.phase) % 2;
                    const swimsRight = cycle < 1;
                    const progress = swimsRight ? cycle : cycle - 1;
                    const fishText = swimsRight ? '><(((０>' : '<０)))><';
                    context.font = `bold ${fontSize * 1.45 * swimmer.scale}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
                    const fishWidth = context.measureText(fishText).width;
                    const travelDistance = bounds.width + fishWidth * 2;
                    const fishX = swimsRight
                        ? -fishWidth + travelDistance * progress
                        : bounds.width + fishWidth - travelDistance * progress;
                    const fishY = bounds.height * (
                        swimmer.level +
                        Math.sin(elapsed * swimmer.bobSpeed + swimmer.bobPhase) * swimmer.bobAmplitude
                    );
                    context.globalAlpha = 0.7;
                    context.fillText(
                        fishText,
                        fishX + Math.sin(elapsed * 0.001 + swimmer.swayPhase) * swimmer.sway,
                        fishY
                    );
                });

                const terrainY = bounds.height - fontSize * 1.2;
                context.globalAlpha = 1;
                context.font = `bold ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
                context.fillStyle = isDarkTheme ? '#5B7896' : '#5F7B8E';
                const terrain = '_,.-~^~-.,_,.-~^~-.,_';
                const terrainWidth = context.measureText(terrain).width;
                for (let x = -terrainWidth; x < bounds.width + terrainWidth; x += terrainWidth) {
                    context.fillText(terrain, x, terrainY);
                }

                context.fillStyle = isDarkTheme ? '#74B96A' : '#3D8B4D';
                leaves.forEach((leaf) => {
                    const x = bounds.width * leaf.x;
                    const y = terrainY - fontSize * (leaf.level ? 1.7 : 1.1);
                    context.globalAlpha = 0.8;
                    context.font = `bold ${leaf.size}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
                    context.fillText("'┃,", x - leaf.size * 0.8, y);
                });

                clickEffects.forEach((effect, index) => {
                    const age = (elapsed - effect.startedAt) / 900;
                    if (age >= 1) {
                        clickEffects.splice(index, 1);
                        return;
                    }
                    const radius = fontSize * (2 + age * 8);
                    context.globalAlpha = (1 - age) * 0.9;
                    context.fillStyle = color;
                    context.font = `bold ${fontSize * (1 + age * 0.45)}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
                    context.fillText('*', effect.x - radius, effect.y);
                    context.fillText('o', effect.x + radius, effect.y);
                    context.fillText('.', effect.x, effect.y - radius * 0.55);
                    context.fillText('.', effect.x, effect.y + radius * 0.55);
                });
                context.globalAlpha = 1;
            }

            function animate(timestamp) {
                if (timestamp - lastFrame > 33) {
                    draw(timestamp);
                    lastFrame = timestamp;
                }
                animationFrame = requestAnimationFrame(animate);
            }

            const observer = new ResizeObserver(() => draw(performance.now()));
            observer.observe(canvas);
            document.addEventListener('click', (event) => {
                if (reducedMotion.matches) return;
                const bounds = canvas.getBoundingClientRect();
                if (
                    event.clientX < bounds.left ||
                    event.clientX > bounds.right ||
                    event.clientY < bounds.top ||
                    event.clientY > bounds.bottom
                ) return;
                clickEffects.push({
                    x: event.clientX - bounds.left,
                    y: event.clientY - bounds.top,
                    startedAt: performance.now()
                });
                if (clickEffects.length > 8) clickEffects.shift();
            });
            reducedMotion.addEventListener('change', () => {
                if (reducedMotion.matches) {
                    cancelAnimationFrame(animationFrame);
                    draw();
                } else {
                    lastFrame = 0;
                    animationFrame = requestAnimationFrame(animate);
                }
            });
            draw();
            if (!reducedMotion.matches) animationFrame = requestAnimationFrame(animate);
            window.addEventListener('pageshow', (event) => {
                if (!event.persisted) return;
                observer.observe(canvas);
                draw();
                if (!reducedMotion.matches) {
                    lastFrame = 0;
                    animationFrame = requestAnimationFrame(animate);
                }
            });
            window.addEventListener('pagehide', () => {
                cancelAnimationFrame(animationFrame);
                observer.disconnect();
            });
        })();